import { useState } from "react";
import { api } from "../../utils/api";

export default function SalesTargetPanel({ onTargetGenerated }) {
  const [period, setPeriod] = useState("daily");
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState(null);
  const [error, setError] = useState(null);

  const generateTarget = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await api("/api/reports/auto", "POST", { period });
      if (
        !res?.target ||
        (res.target.target_amount == null && res.target.targetAmount == null)
      ) {
        throw new Error("Target generation returned no target data");
      }

      setTarget(res.target);
      onTargetGenerated?.();
    } catch (err) {
      console.error(err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const targetAmount = target?.target_amount ?? target?.targetAmount;
  const baselineAvg = target?.baseline_avg ?? target?.baselineAvg;
  const growthFactor = target?.growth_factor ?? target?.growthFactor;

  return (
    <div className="bg-white rounded-xl shadow p-5">
      <h2 className="text-xl font-semibold mb-3">🎯 Sales Targets</h2>

      <div className="flex flex-wrap items-end gap-3">
        <label className="block space-y-1 text-sm font-medium">
          <span>Target Period</span>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="block border rounded px-3 py-2"
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </label>

        <button
          onClick={generateTarget}
          disabled={loading}
          className="bg-black text-white px-4 py-2 rounded disabled:opacity-60"
        >
          {loading ? "Calculating..." : "Auto Generate"}
        </button>
      </div>

      {error && (
        <p className="mt-3 text-sm text-red-600">{error}</p>
      )}

      {target && (
        <div className="mt-4 text-sm">
          <p>
            <strong>Target:</strong> {targetAmount}
          </p>
          {baselineAvg != null && (
            <p>
              <strong>Baseline Avg:</strong> {Math.round(baselineAvg)}
            </p>
          )}
          {growthFactor != null && (
            <p>
              <strong>Growth Bias:</strong>{" "}
              {(growthFactor * 100).toFixed(1)}%
            </p>
          )}
        </div>
      )}
    </div>
  );
}
