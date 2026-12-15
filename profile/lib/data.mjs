import fs from 'node:fs/promises';

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function buildSampleCalendar() {
  const rand = seededRandom(20261215);
  const weeks = [];
  // 53 weeks ending 2026-12-15 (Tuesday -> pad week 52 up to Tuesday)
  const end = new Date('2026-12-15T00:00:00Z');
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (52 * 7 + end.getUTCDay()));

  let totalContributions = 0;
  const cur = new Date(start);
  let dayIdx = 0;

  while (cur <= end) {
    const week = { contributionDays: [] };
    for (let d = 0; d < 7 && cur <= end; d++) {
      const iso = cur.toISOString().slice(0, 10);
      let count = 0;
      // Inject a clean 19-day longest streak around days 190..208 and an active 6-day current streak
      if (dayIdx >= 190 && dayIdx <= 208) {
        count = 2 + Math.floor(rand() * 7);
      } else if (cur >= new Date('2026-12-10T00:00:00Z')) {
        count = 1 + Math.floor(rand() * 5);
      } else {
        const roll = rand();
        if (roll > 0.44) {
          count = roll > 0.9 ? 8 : roll > 0.76 ? 5 : roll > 0.6 ? 3 : 1;
        }
      }
      totalContributions += count;
      week.contributionDays.push({
        date: iso,
        contributionCount: count,
      });
      cur.setUTCDate(cur.getUTCDate() + 1);
      dayIdx++;
    }
    weeks.push(week);
  }

  return { totalContributions, weeks };
}

function buildSampleData(username) {
  return {
    isSample: true,
    username,
    followers: 14,
    repos: 12,
    stars: 28,
    commits: 342,
    pullRequests: 19,
    issues: 11,
    contributionCalendar: buildSampleCalendar(),
    languages: [
      { name: 'JavaScript', color: '#F1E05A', size: 42000 },
      { name: 'TypeScript', color: '#3178C6', size: 24000 },
      { name: 'Python', color: '#3572A5', size: 17000 },
      { name: 'HTML/CSS', color: '#E34C26', size: 11000 },
      { name: 'C++', color: '#F34B7D', size: 6000 },
    ],
  };
}

export async function loadGithubData(dataPath, username) {
  try {
    const raw = await fs.readFile(dataPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.contributionCalendar) {
      return buildSampleData(username);
    }
    return {
      isSample: false,
      ...parsed,
    };
  } catch {
    return buildSampleData(username);
  }
}

export function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function computeStreaks(calendar) {
  const weeks = calendar?.weeks || [];
  const days = [];
  for (const week of weeks) {
    for (const day of week.contributionDays || []) {
      days.push({
        date: day.date,
        count: day.contributionCount || 0,
      });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));

  const totalContributions =
    calendar?.totalContributions ?? days.reduce((sum, d) => sum + d.count, 0);

  let maxCount = 0;
  for (const d of days) {
    if (d.count > maxCount) maxCount = d.count;
  }

  let longestLen = 0;
  let longestStart = null;
  let longestEnd = null;
  let curLen = 0;
  let curStart = null;

  for (const d of days) {
    if (d.count > 0) {
      if (curLen === 0) curStart = d.date;
      curLen++;
      if (curLen >= longestLen) {
        longestLen = curLen;
        longestStart = curStart;
        longestEnd = d.date;
      }
    } else {
      curLen = 0;
      curStart = null;
    }
  }

  const longestDates = new Set();
  if (longestLen > 0 && longestStart && longestEnd) {
    for (const d of days) {
      if (d.date >= longestStart && d.date <= longestEnd && d.count > 0) {
        longestDates.add(d.date);
      }
    }
  }

  // Current streak: count backwards from last day (allow today == 0 if yesterday > 0)
  let currentLen = 0;
  let currentStart = null;
  let currentEnd = null;
  if (days.length > 0) {
    let idx = days.length - 1;
    if (days[idx].count === 0 && idx > 0 && days[idx - 1].count > 0) {
      idx--;
    }
    if (days[idx].count > 0) {
      currentEnd = days[idx].date;
      while (idx >= 0 && days[idx].count > 0) {
        currentStart = days[idx].date;
        currentLen++;
        idx--;
      }
    }
  }

  const firstDate = days[0]?.date || null;
  const lastDate = days[days.length - 1]?.date || null;

  return {
    totalContributions,
    maxCount,
    firstDate,
    lastDate,
    longest: {
      length: longestLen,
      start: longestStart,
      end: longestEnd,
      dates: longestDates,
    },
    current: {
      length: currentLen,
      start: currentStart,
      end: currentEnd,
    },
  };
}

/**
 * Allocates top languages into exact integer percentages summing to 100 (for a 10x10 grid).
 */
export function computeLanguageGrid(languages) {
  const valid = (languages || []).filter((l) => l && l.size > 0);
  if (valid.length === 0) {
    return [{ name: 'No data', pct: 100 }];
  }

  const top = valid.slice(0, 4);
  const restSize = valid.slice(4).reduce((s, l) => s + l.size, 0);
  const buckets = [...top];
  if (restSize > 0) {
    if (valid.length === 5) {
      buckets.push(valid[4]);
    } else {
      buckets.push({ name: 'Other', size: restSize });
    }
  }

  const total = buckets.reduce((s, b) => s + b.size, 0);
  const exact = buckets.map((b) => ({
    name: b.name,
    raw: (b.size / total) * 100,
  }));

  const floored = exact.map((e) => ({
    name: e.name,
    pct: Math.floor(e.raw),
    rem: e.raw - Math.floor(e.raw),
  }));

  let remaining = 100 - floored.reduce((s, f) => s + f.pct, 0);
  const byRem = [...floored].sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < byRem.length && remaining > 0; i++) {
    byRem[i].pct++;
    remaining--;
  }

  return floored.filter((f) => f.pct > 0);
}
