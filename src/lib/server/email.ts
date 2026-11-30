// EMAIL (Resend) — DISABLED together with password reset. Original code kept below, commented out.
// import "server-only";
//
// /**
//  * Transactional email through Resend (https://resend.com). Needs RESEND_API_KEY.
//  * EMAIL_FROM sets the sender, e.g. "Career Counsellor <no-reply@yourdomain.com>" (the domain must be verified
//  * in Resend). Without a verified domain, Resend's test sender onboarding@resend.dev can only email the
//  * address that owns the Resend account.
//  */
// export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY?.trim());
//
// export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<{ ok: boolean; error?: string }> {
//   const key = process.env.RESEND_API_KEY?.trim();
//   if (!key) return { ok: false, error: "EMAIL_NOT_CONFIGURED" };
//   const from = process.env.EMAIL_FROM?.trim() || "Career Counsellor <onboarding@resend.dev>";
//   try {
//     const r = await fetch("https://api.resend.com/emails", {
//       method: "POST",
//       headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
//       body: JSON.stringify({ from, to: [to], subject, html, text }),
//       signal: AbortSignal.timeout(15_000),
//     });
//     if (r.ok) return { ok: true };
//     const body = await r.text();
//     console.warn(`[email] Resend HTTP ${r.status}: ${body.slice(0, 200)}`);
//     return { ok: false, error: `HTTP_${r.status}` };
//   } catch (err) {
//     console.warn("[email] send failed:", err instanceof Error ? err.message : err);
//     return { ok: false, error: "NETWORK" };
//   }
// }
//
// const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
//
// /** The password-reset email: a 6-digit code, valid for 15 minutes. */
// export function resetEmail(name: string, code: string): { subject: string; html: string; text: string } {
//   const spaced = code.split("").join(" ");
//   const subject = `${code} is your Career Counsellor reset code`;
//   const text = `Hi ${name},\n\nYour password reset code is ${code}. It expires in 15 minutes.\n\nIf you didn't ask to reset your password, you can ignore this email; your password won't change.\n\nCareer Counsellor · WAECS`;
//   const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b">
// <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
// <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px">
// <tr><td style="font-size:15px;font-weight:600;letter-spacing:-0.01em">Career Counsellor</td></tr>
// <tr><td style="padding-top:24px;font-size:22px;font-weight:600">Reset your password</td></tr>
// <tr><td style="padding-top:12px;font-size:14px;line-height:1.6;color:#52525b">Hi ${esc(name)}, use this code to choose a new password. It expires in <b>15 minutes</b>.</td></tr>
// <tr><td style="padding:24px 0"><div style="font-size:32px;font-weight:700;letter-spacing:6px;text-align:center;background:#f4f4f5;border-radius:12px;padding:18px 0;font-family:SFMono-Regular,Menlo,Consolas,monospace">${spaced}</div></td></tr>
// <tr><td style="font-size:13px;line-height:1.6;color:#71717a">If you didn't ask for this, ignore this email. Your password won't change. Never share this code with anyone, including us.</td></tr>
// <tr><td style="padding-top:24px;font-size:12px;color:#a1a1aa">Career Counsellor · WAECS (WAE Consultancy Services)</td></tr>
// </table></td></tr></table></body></html>`;
//   return { subject, html, text };
// }

export {};
