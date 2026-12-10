"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { Card, IconSliders, btnCls } from "@/components/ui";
import { api } from "@/lib/api";

type Model = {
  id: string;
  name: string;
  input_price_per_m: number;
  output_price_per_m: number;
  off_peak_input?: number;
  off_peak_output?: number;
  recommended?: boolean;
  tag?: string;
};

type Provider = {
  id: string;
  name: string;
  base_url?: string;
  key_prefix?: string;
  key_hint?: string;
  note?: string;
  models: Model[];
};

type LlmSetting = {
  provider: string;
  model: string;
  use_default: boolean;
  catalog_version?: number;
  catalog_updated?: string;
  providers: Provider[];
};

type UsageRow = {
  session_id: number;
  provider: string;
  model: string;
  call_count: number;
  input_tokens: number;
  output_tokens: number;
  cost_yuan: number;
  created_at: string;
  target_role?: string;
  target_company?: string;
  status?: string;
};

type Usage = {
  total_input_tokens: number;
  total_output_tokens: number;
  total_cost_yuan: number;
  session_count: number;
  recent: UsageRow[];
};

const INPUT_CLS =
  "h-11 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-900 placeholder-zinc-400 outline-none transition-all focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-sky-500";

function formatPrice(m: Model) {
  if (m.input_price_per_m === 0 && m.output_price_per_m === 0) {
    return "免费";
  }
  let text = `输入 ¥${m.input_price_per_m}/百万 · 输出 ¥${m.output_price_per_m}/百万`;
  if (m.off_peak_input != null && m.off_peak_output != null) {
    text += `（闲时约 ¥${m.off_peak_input}/¥${m.off_peak_output}）`;
  }
  return text;
}

function formatTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export default function SettingsPage() {
  return <SettingsBody />;
}

function SettingsBody() {
  const [data, setData] = useState<LlmSetting | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [provider, setProvider] = useState("opencode-go");
  const [model, setModel] = useState("deepseek-v4.1-flash");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    reloadSettings();
    loadUsage();
  }, []);

  function loadUsage() {
    api<Usage>("/api/settings/usage")
      .then(setUsage)
      .catch(() => {});
  }

  function reloadSettings() {
    api<LlmSetting>("/api/settings/llm")
      .then((d) => {
        setData(d);
        setProvider(d.provider);
        setModel(d.model);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "加载失败");
      });
  }

  const providers = data?.providers ?? [];
  const current = providers.find((p) => p.id === provider);
  const currentModel = current?.models.find((m) => m.id === model);

  async function save() {
    setError("");
    setOk("");
    setSaving(true);
    try {
      const res = await api<LlmSetting>("/api/settings/llm", {
        method: "PUT",
        body: JSON.stringify({ provider, model, api_key: apiKey }),
      });
      setData(res);
      setApiKey("");
      setOk(res.use_default ? "已保存，将使用服务端环境 Key" : "已保存，后续面试将使用你的模型");
      loadUsage();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    }
    setSaving(false);
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-6 py-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          模型与端点
        </h1>
      </div>

      {error && (
        <div className="animate-fade-in rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </div>
      )}
      {ok && (
        <div className="animate-fade-in rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-400">
          {ok}
        </div>
      )}

      {!data ? (
        <div className="flex flex-1 items-center justify-center text-zinc-500">加载中…</div>
      ) : (
        <Card className="flex flex-col gap-5 p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
              <IconSliders className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                当前状态
              </div>
              <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                {data.use_default
                  ? `使用服务端环境 Key（${current?.name ?? data.provider} / ${data.model}）`
                  : `使用你的 Key（${data.provider} / ${data.model}）`}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              模型服务商
            </label>
            <select
              value={provider}
              onChange={(e) => {
                const p = providers.find((x) => x.id === e.target.value);
                setProvider(e.target.value);
                const preferred =
                  p?.models.find((m) => m.recommended) ?? p?.models[0];
                if (preferred) setModel(preferred.id);
              }}
              className={INPUT_CLS}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {current?.note ? (
              <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{current.note}</p>
            ) : null}
            {current?.key_hint ? (
              <p className="mt-1 text-xs text-zinc-400">{current.key_hint}</p>
            ) : null}
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              模型
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className={INPUT_CLS}
            >
              {current?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.tag ? ` [${m.tag}]` : ""} — {formatPrice(m)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              API Key
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                current?.key_prefix
                  ? `${current.key_prefix}…（留空则该服务商回落到服务端环境 Key）`
                  : "留空则回落到服务端环境 Key"
              }
              className={INPUT_CLS}
              autoComplete="off"
            />
            {current && currentModel ? (
              <p className="mt-1 text-xs text-zinc-400">
                当前选择：{current.name} · {currentModel.name}
              </p>
            ) : null}
          </div>

          <div className="flex justify-end">
            <button onClick={save} disabled={saving} className={btnCls("primary")}>
              {saving ? "保存中…" : "保存配置"}
            </button>
          </div>
        </Card>
      )}

      {usage ? (
        <Card className="flex flex-col gap-4 p-6">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">用量与花费</h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              累计 {formatTokens(usage.total_input_tokens)} 输入 token ·{" "}
              {formatTokens(usage.total_output_tokens)} 输出 token · ¥
              {usage.total_cost_yuan.toFixed(4)} · {usage.session_count} 场面试
            </p>
          </div>
          {usage.recent.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-zinc-600 dark:text-zinc-300">
                <thead>
                  <tr className="border-b border-zinc-100 text-zinc-400 dark:border-zinc-800">
                    <th className="py-2 pr-3 font-medium">面试</th>
                    <th className="py-2 pr-3 font-medium">模型</th>
                    <th className="py-2 pr-3 font-medium">调用</th>
                    <th className="py-2 pr-3 font-medium">Token</th>
                    <th className="py-2 font-medium">花费</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.recent.slice(0, 5).map((row) => (
                    <tr key={row.session_id} className="border-b border-zinc-50 last:border-0 dark:border-zinc-800/60">
                      <td className="py-2 pr-3">
                        #{row.session_id}
                        {row.target_role ? ` · ${row.target_role}` : ""}
                      </td>
                      <td className="py-2 pr-3">
                        {row.provider} / {row.model}
                      </td>
                      <td className="py-2 pr-3">{row.call_count}</td>
                      <td className="py-2 pr-3">
                        {formatTokens(row.input_tokens)} / {formatTokens(row.output_tokens)}
                      </td>
                      <td className="py-2">¥{row.cost_yuan.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-zinc-400">还没有用量记录，开始面试后会在这里汇总。</p>
          )}
        </Card>
      ) : null}

      {data ? (
        <div className="flex justify-end">
          <Link href="/interview/new" className={btnCls("primary")}>
            开始面试 →
          </Link>
        </div>
      ) : null}
    </div>
  );
}
