const DAY = 86400000;
export function visitorGrowth(report, days = 180, aggregation = "month") {
  const end = Date.parse(report.window.end),
    today = Math.floor(end / DAY) * DAY;
  const rows = report.growthTrend || [];
  const values = new Map(rows.map((r) => [r.timestamp, r.visits]));
  const key = (t) => new Date(t).toISOString().slice(0, 10);
  function total(start, stop) {
    let sum = 0;
    for (let t = start; t < stop; t += DAY) {
      const value = values.get(key(t));
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      sum += value;
    }
    return sum;
  }
  const recent = total(today - 30 * DAY, today),
    previous = total(today - 60 * DAY, today - 30 * DAY);
  const change =
    recent === null || previous === null || previous === 0
      ? null
      : ((recent - previous) / previous) * 100;
  const observed = rows.filter((r) => r.visits !== null);
  const first = observed[0]?.timestamp;
  const start = Math.max(
    first ? Date.parse(first) : today,
    today - (days - 1) * DAY,
  );
  const bars = new Map(),
    rolling = [];
  for (let t = start; t < end; t += DAY) {
    const date = new Date(t);
    if (aggregation === "month") date.setUTCDate(1);
    else date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const bucket = key(date.getTime());
    if (!bars.has(bucket))
      bars.set(bucket, {
        timestamp: bucket,
        visits: 0,
        reported: 0,
        partial: date.getTime() < start,
      });
    const bar = bars.get(bucket);
    const value = values.get(key(t));
    if (value === null || value === undefined) {
      bar.partial = true;
    } else {
      bar.visits += value;
      bar.reported++;
    }
    if (t >= today) bar.partial = true;
    rolling.push({
      timestamp: key(t),
      visits: t >= today ? null : total(t - 29 * DAY, t + DAY),
    });
  }
  return {
    recent,
    previous,
    change,
    first,
    bars: [...bars.values()].map((b) => ({
      ...b,
      visits: b.reported ? b.visits : null,
      label: b.timestamp + (b.partial ? " *" : ""),
    })),
    rolling,
  };
}
