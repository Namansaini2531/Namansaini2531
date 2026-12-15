import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_DIR = path.join(__dirname, 'data');
const OUT_PATH = path.join(DATA_DIR, 'github.json');

const USER_STATS_QUERY = `
query ($login: String!, $after: String) {
  user(login: $login) {
    login
    name
    followers {
      totalCount
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
            color
          }
        }
      }
    }
    repositories(
      first: 100
      after: $after
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: STARGAZERS, direction: DESC }
    ) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

const REPOS_PAGE_QUERY = `
query ($login: String!, $after: String) {
  user(login: $login) {
    repositories(
      first: 100
      after: $after
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: STARGAZERS, direction: DESC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

async function graphql(token, username, query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${username}-profile-cards`,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${body}`);
  }

  const json = await res.json();
  if (json.errors && json.errors.length > 0) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function main() {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    console.log('No GITHUB_TOKEN found; skipping GitHub API fetch.');
    process.exit(0);
  }

  const configRaw = await fs.readFile(CONFIG_PATH, 'utf8');
  const config = JSON.parse(configRaw);
  const username = config.username;
  if (!username) {
    throw new Error('Missing "username" in profile/config.json');
  }

  const firstData = await graphql(token, username, USER_STATS_QUERY, {
    login: username,
    after: null,
  });

  const user = firstData.user;
  if (!user) {
    throw new Error(`GitHub user "${username}" not found.`);
  }

  const repoNodes = [...(user.repositories.nodes || [])];
  let pageInfo = user.repositories.pageInfo;

  while (pageInfo?.hasNextPage) {
    const nextData = await graphql(token, username, REPOS_PAGE_QUERY, {
      login: username,
      after: pageInfo.endCursor,
    });
    const nextRepos = nextData.user.repositories;
    repoNodes.push(...(nextRepos.nodes || []));
    pageInfo = nextRepos.pageInfo;
  }

  let stars = 0;
  const languageMap = new Map();

  for (const repo of repoNodes) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const langName = edge.node?.name;
      if (!langName) continue;
      const existing = languageMap.get(langName) || {
        name: langName,
        color: edge.node.color || '#888888',
        size: 0,
      };
      existing.size += edge.size || 0;
      languageMap.set(langName, existing);
    }
  }

  const languages = Array.from(languageMap.values()).sort((a, b) => b.size - a.size);
  const totalLanguageSize = languages.reduce((sum, l) => sum + l.size, 0);

  const output = {
    fetchedAt: new Date().toISOString(),
    username: user.login,
    followers: user.followers?.totalCount ?? 0,
    repos: user.repositories?.totalCount ?? repoNodes.length,
    stars,
    commits: user.contributionsCollection?.totalCommitContributions ?? 0,
    pullRequests: user.pullRequests?.totalCount ?? user.contributionsCollection?.totalPullRequestContributions ?? 0,
    issues: user.issues?.totalCount ?? user.contributionsCollection?.totalIssueContributions ?? 0,
    contributionsCollection: {
      totalCommitContributions: user.contributionsCollection?.totalCommitContributions ?? 0,
      totalPullRequestContributions: user.contributionsCollection?.totalPullRequestContributions ?? 0,
      totalIssueContributions: user.contributionsCollection?.totalIssueContributions ?? 0,
      restrictedContributionsCount: user.contributionsCollection?.restrictedContributionsCount ?? 0,
    },
    contributionCalendar: user.contributionsCollection?.contributionCalendar ?? {
      totalContributions: 0,
      weeks: [],
    },
    totalLanguageSize,
    languages,
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Saved GitHub data for ${username} to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
