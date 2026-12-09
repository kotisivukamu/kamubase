import { type Html, html, type SenderDomainCheck, type Ui } from "@kamubase/core";
import type { Fmt } from "./pages.ts";
import type { SendingTexts, Transport } from "./sendingtext.ts";

/** The `sending` row (migration 003). */
export interface SendingRow {
  transport: Transport;
  from_address: string;
  smtp_host: string;
  smtp_port: number;
  smtp_security: "starttls" | "tls";
  smtp_username: string;
  ses_region: string;
  ses_topic_arn: string;
  per_second: number;
  per_batch: number;
  tested_fingerprint: string | null;
  tested_at: string | null;
  tested_to: string | null;
  test_error: string | null;
  test_error_at: string | null;
}

export interface Readiness {
  ready: boolean;
  /** Why not, in the page's words. */
  reasons: string[];
  /** The configuration changed since a test that went through. */
  stale: boolean;
}

export interface SendingView {
  row: SendingRow;
  readiness: Readiness;
  secrets: { name: string; set: boolean }[];
  editorEmail: string;
  hookUrl: string;
  flash: Html | "";
  /** A refused save: the field's problem, and the values as posted. */
  invalid?: { field: keyof SendingTexts["invalid"]; values: SendingRow };
  dns?: { check?: SenderDomainCheck; error?: string; selector: string };
}

/** The sending page: status, provider, secrets, test, rate, DNS checklist, bounces. Cards that act on their own. */
export function sendingMain(ui: Ui, t: SendingTexts, fmt: Fmt, v: SendingView): Html {
  const r = v.invalid?.values ?? v.row;
  const err = (field: keyof SendingTexts["invalid"]) => (v.invalid?.field === field ? t.invalid[field] : undefined);
  const saved = v.row;

  const status = v.readiness.ready
    ? ui.alert({ tone: "success", title: t.readyTitle, text: t.ready(t.providerNames[saved.transport as Exclude<Transport, "">], saved.from_address || "-", fmt.dateTime(saved.tested_at)) })
    : ui.alert({
        tone: "warning",
        title: t.notReadyTitle,
        text: html`<strong>${v.readiness.reasons.join(" ")}</strong> ${t.gateText}`,
      });

  const provider = ui.card({
    title: t.providerTitle,
    description: t.providerDescription,
    form: { method: "post", action: "/admin/sending", id: "news-sending-form" },
    class: "news-sending",
    body: html`${ui.radios({
      legend: t.providerLegend,
      name: "transport",
      value: r.transport,
      options: (["smtp", "ses", "platform"] as const).map((k) => ({ value: k, label: t.providerNames[k], hint: t.providerHints[k] })),
    })}${err("transport") ? ui.alert({ tone: "danger", text: err("transport")! }) : ""}
<div class="kb-form-grid">${ui.input({ label: t.fromAddress, name: "from_address", type: "email", value: r.from_address, hint: t.fromAddressHint, error: err("from"), full: true, autocomplete: "off" })}</div>
<h3 class="news-subhead">${t.smtpTitle}</h3><p class="text-sm text-muted-foreground">${t.smtpDescription}</p>
<div class="kb-form-grid">
${ui.input({ label: t.host, name: "smtp_host", value: r.smtp_host, hint: t.hostHint, error: err("host"), autocomplete: "off", attrs: { spellcheck: "false" } })}
${ui.input({ label: t.port, name: "smtp_port", type: "number", value: r.smtp_port, error: err("port"), attrs: { min: 1, max: 65535 } })}
${ui.select({ label: t.security, name: "smtp_security", value: r.smtp_security, options: [{ value: "starttls", label: t.securityOptions.starttls }, { value: "tls", label: t.securityOptions.tls }] })}
${ui.input({ label: t.username, name: "smtp_username", value: r.smtp_username, hint: t.usernameHint, optional: true, autocomplete: "off", attrs: { spellcheck: "false" } })}
</div>
<h3 class="news-subhead">${t.sesTitle}</h3><p class="text-sm text-muted-foreground">${t.sesDescription}</p>
<div class="kb-form-grid">
${ui.input({ label: t.region, name: "ses_region", value: r.ses_region, hint: t.regionHint, error: err("region"), autocomplete: "off", attrs: { spellcheck: "false" } })}
${ui.input({ label: t.topicArn, name: "ses_topic_arn", value: r.ses_topic_arn, hint: t.topicArnHint, error: err("topic"), optional: true, autocomplete: "off", attrs: { spellcheck: "false" } })}
</div>`,
    footer: { text: t.saveResets, actions: ui.button({ label: t.save, type: "submit", variant: "primary", size: "sm" }) },
  });

  const secrets = ui.card({
    title: t.secretsTitle,
    description: t.secretsDescription,
    body:
      v.secrets.length === 0
        ? html`<p class="text-muted-foreground">${saved.transport ? t.secretsNone : t.bouncesNone}</p>`
        : ui.table({
            caption: t.secretsTitle,
            columns: [{ label: t.secretName, primary: true }, { label: t.secretState }],
            rows: v.secrets.map((s) => [
              html`<code class="font-mono">${s.name}</code> <span class="text-muted-foreground">${t.secretFor[s.name] ?? ""}</span>`,
              ui.badge(s.set ? t.secretSet : t.secretMissing, s.set ? "success" : "danger"),
            ]),
          }),
  });

  const lastTest =
    saved.test_error && saved.test_error_at && (!saved.tested_at || saved.test_error_at >= saved.tested_at)
      ? ui.alert({ tone: "danger", text: t.testFailed(saved.test_error, fmt.dateTime(saved.test_error_at)) })
      : saved.tested_at && saved.tested_to
        ? v.readiness.stale
          ? ui.alert({ tone: "warning", text: t.testStale })
          : ui.alert({ tone: "success", text: t.testOk(saved.tested_to, fmt.dateTime(saved.tested_at)) })
        : "";
  const canTest = saved.transport !== "" && v.secrets.every((s) => s.set);
  const test = ui.card({
    title: t.testTitle,
    description: t.testDescription(v.editorEmail),
    form: { method: "post", action: "/admin/sending/test" },
    body: html`${lastTest}${canTest ? "" : html`<p class="text-sm text-muted-foreground">${t.testNeedsSettings}</p>`}`,
    footer: { actions: ui.button({ label: t.testButton, type: "submit", variant: v.readiness.ready ? "secondary" : "primary", size: "sm", icon: "mail", disabled: !canTest }) },
  });

  const throttle = ui.card({
    title: t.throttleTitle,
    description: t.throttleDescription,
    form: { method: "post", action: "/admin/sending/throttle" },
    body: html`<div class="kb-form-grid">
${ui.input({ label: t.perSecond, name: "per_second", type: "number", value: r.per_second, hint: t.perSecondHint, attrs: { min: 0.1, max: 100, step: 0.1 } })}
${ui.input({ label: t.perBatch, name: "per_batch", type: "number", value: r.per_batch, hint: t.perBatchHint, attrs: { min: 1, max: 1000, step: 1 } })}
</div>`,
    footer: { actions: ui.button({ label: t.save, type: "submit", size: "sm" }) },
  });

  const row = (label: string, found: boolean, detail: Html | string, help: string) =>
    html`<li class="news-dns-row"><span class="news-dns-name">${label}</span>${ui.badge(found ? t.dnsFound : t.dnsMissing, found ? "success" : "warning")}<span class="news-dns-detail">${detail}</span>${found ? "" : html`<span class="text-sm text-muted-foreground news-dns-help">${help}</span>`}</li>`;
  const dnsResult = v.dns?.error
    ? ui.alert({ tone: "danger", text: t.dnsFailed(v.dns.error) })
    : v.dns?.check
      ? html`<ul class="news-dns">
${row(t.dnsSpf, v.dns.check.spf !== null, html`<code class="font-mono news-break">${v.dns.check.spf ?? ""}</code>`, t.dnsHelp.spf)}
${row(t.dnsDkim, v.dns.check.dkim.length > 0, v.dns.check.dkim.length ? t.dnsDkimFound(v.dns.check.dkim) : t.dnsDkimMissing, t.dnsHelp.dkim)}
${row(t.dnsDmarc, v.dns.check.dmarc !== null, html`<code class="font-mono news-break">${v.dns.check.dmarc ?? ""}</code>`, t.dnsHelp.dmarc)}
</ul>`
      : "";
  const domain = saved.from_address.split("@")[1] ?? "";
  const dns = ui.card({
    title: domain ? `${t.dnsTitle}: ${domain}` : t.dnsTitle,
    description: t.dnsDescription,
    attrs: { id: "dns" },
    form: { method: "get", action: "/admin/sending#dns" },
    body: html`<input type="hidden" name="dns" value="1">${dnsResult}${domain ? "" : html`<p class="text-sm text-muted-foreground">${t.dnsNeedsFrom}</p>`}
<div class="kb-form-grid">${ui.input({ label: t.dnsSelector, name: "selector", value: v.dns?.selector ?? "", hint: t.dnsSelectorHint, optional: true, autocomplete: "off", attrs: { spellcheck: "false" } })}</div>`,
    footer: { actions: ui.button({ label: t.dnsButton, type: "submit", size: "sm", icon: "search", disabled: !domain }) },
  });

  const bouncesBody =
    saved.transport === "ses"
      ? html`<p>${t.bouncesSesIntro}</p><ol class="news-steps">${t.bouncesSes(v.hookUrl).map((s) => html`<li>${s}</li>`)}</ol>${ui.code(v.hookUrl, { label: "URL" })}`
      : saved.transport === "smtp"
        ? ui.alert({ tone: "neutral", text: t.bouncesSmtp })
        : saved.transport === "platform"
          ? html`<p>${t.bouncesPlatform}</p>`
          : html`<p class="text-muted-foreground">${t.bouncesNone}</p>`;
  const bounces = ui.card({ title: t.bouncesTitle, body: bouncesBody });

  return html`${v.flash}${status}<div class="kb-settings">${provider}${secrets}${test}${throttle}${dns}${bounces}</div>`;
}
