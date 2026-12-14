export interface Usage {
  plan: string;
  month: { queries: number; tokens: number };
  limits: { queries: number; tokens: number };
  daily: { day: string; queries: number; answered: number; tokens: number }[];
}

const pct = (used: number, limit: number) => Math.min(100, limit ? Math.round((used / limit) * 100) : 0);
const fmt = (n: number) => n.toLocaleString("en-US");

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const p = pct(used, limit);
  return (
    <div className="meter">
      <div className="meter-top">
        <span>{label}</span>
        <span className="muted">{fmt(used)} of {fmt(limit)} ({p}%)</span>
      </div>
      <div className={`bar${p >= 90 ? " hot" : ""}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
        <i style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

export function UsageCard({ usage }: { usage: Usage }) {
  const max = Math.max(1, ...usage.daily.map((d) => d.queries));
  const answered = usage.daily.reduce((s, d) => s + d.answered, 0);
  const total = usage.daily.reduce((s, d) => s + d.queries, 0);
  return (
    <section className="panel" aria-label="Usage this month">
      <div className="panel-head">
        <h2>Usage this month</h2>
        <span className="small muted">{total ? `${Math.round((answered / total) * 100)}% answered from the documents` : "No questions yet"}</span>
      </div>
      <div className="panel-body stack">
        <div className="grid2">
          <Meter label="Questions" used={usage.month.queries} limit={usage.limits.queries} />
          <Meter label="Tokens" used={usage.month.tokens} limit={usage.limits.tokens} />
        </div>
        {usage.month.queries >= usage.limits.queries && <p className="error">The question limit of the {usage.plan} plan is used up. Visitors will see the assistant as unavailable until next month.</p>}
        <div>
          <p className="small muted" style={{ margin: "0 0 4px" }}>Questions per day, last 30 days</p>
          {usage.daily.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>Nothing to chart yet. Ask a question in an assistant, or embed the widget and wait for visitors.</p>
          ) : (
            <div className="spark" role="img" aria-label={`Questions per day over the last ${usage.daily.length} days with data`}>
              {usage.daily.map((d) => (
                <i key={d.day} title={`${d.day}: ${d.queries} questions`} style={{ height: `${Math.max(4, (d.queries / max) * 100)}%` }} />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
