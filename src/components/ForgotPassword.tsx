// FORGOT PASSWORD UI — DISABLED (not needed for now). Original code kept below, commented out.
// "use client";
//
// import { useEffect, useState } from "react";
// import { ArrowLeft, Check, Eye, EyeOff, Loader2, Mail } from "lucide-react";
//
// type User = { id: string; name: string; email?: string; role: "USER" | "COUNSELLOR" | "ADMIN"; provider: string };
//
// /**
//  * Forgot password: 1) email → 6-digit code is emailed (Resend), 2) code + new password → signed in.
//  */
// export default function ForgotPassword({ initialEmail, onBack, onDone }: { initialEmail: string; onBack: () => void; onDone: (user: User) => void }) {
//   const [step, setStep] = useState<"email" | "code">("email");
//   const [email, setEmail] = useState(initialEmail);
//   const [code, setCode] = useState("");
//   const [password, setPassword] = useState("");
//   const [confirm, setConfirm] = useState("");
//   const [show, setShow] = useState(false);
//   const [busy, setBusy] = useState(false);
//   const [error, setError] = useState<string | null>(null);
//   const [info, setInfo] = useState<string | null>(null);
//   const [cooldown, setCooldown] = useState(0);
//
//   useEffect(() => {
//     if (cooldown <= 0) return;
//     const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
//     return () => clearTimeout(t);
//   }, [cooldown]);
//
//   const call = async (body: Record<string, unknown>) => {
//     const res = await fetch("/api/auth/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
//     const data = await res.json().catch(() => ({}));
//     return { ok: res.ok, data };
//   };
//
//   const requestCode = async () => {
//     setError(null);
//     setBusy(true);
//     try {
//       const { ok, data } = await call({ action: "request", email });
//       if (!ok) return setError(data.message || "Couldn't send the code. Please try again.");
//       setInfo(data.message);
//       setStep("code");
//       setCooldown(60);
//     } catch {
//       setError("Network error. Please try again.");
//     } finally {
//       setBusy(false);
//     }
//   };
//
//   const confirmReset = async () => {
//     setError(null);
//     if (code.replace(/\D/g, "").length !== 6) return setError("Enter the 6-digit code from the email.");
//     if (password.length < 8) return setError("Choose a password of at least 8 characters.");
//     if (password !== confirm) return setError("The two passwords don't match.");
//     setBusy(true);
//     try {
//       const { ok, data } = await call({ action: "confirm", email, code, password });
//       if (!ok) return setError(data.message || "Couldn't reset the password.");
//       onDone(data.user);
//     } catch {
//       setError("Network error. Please try again.");
//     } finally {
//       setBusy(false);
//     }
//   };
//
//   const input = "w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500";
//   return (
//     <div className="space-y-4 text-xs" data-testid="forgot-password">
//       <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 cursor-pointer">
//         <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
//       </button>
//       <div className="text-center">
//         <div className="mx-auto w-10 h-10 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center mb-3">
//           <Mail className="w-4 h-4 text-zinc-300" />
//         </div>
//         <div className="text-sm text-zinc-100 font-medium">{step === "email" ? "Reset your password" : "Check your email"}</div>
//         <p className="mt-1 text-zinc-400 leading-relaxed">
//           {step === "email" ? "We'll email you a 6-digit code to choose a new password." : info || `We sent a code to ${email}.`}
//         </p>
//       </div>
//       {error && <div className="p-2.5 rounded-xl bg-red-950/50 border border-red-900/70 text-red-300 text-center" role="alert">{error}</div>}
//
//       {step === "email" ? (
//         <form
//           className="space-y-2.5"
//           onSubmit={(e) => {
//             e.preventDefault();
//             void requestCode();
//           }}
//         >
//           <input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" className={input} aria-label="Email address" />
//           <button type="submit" disabled={busy} className="w-full py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2">
//             {busy && <Loader2 className="w-4 h-4 animate-spin" />} Send code
//           </button>
//         </form>
//       ) : (
//         <form
//           className="space-y-2.5"
//           onSubmit={(e) => {
//             e.preventDefault();
//             void confirmReset();
//           }}
//         >
//           <input
//             inputMode="numeric"
//             autoComplete="one-time-code"
//             autoFocus
//             maxLength={7}
//             value={code}
//             onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
//             placeholder="6-digit code"
//             aria-label="6-digit code"
//             className={`${input} text-center tracking-[0.5em] font-mono text-base`}
//           />
//           <div className="relative">
//             <input type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password (8+ characters)" aria-label="New password" autoComplete="new-password" className={`${input} pr-11`} />
//             <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer">
//               {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
//             </button>
//           </div>
//           <input type={show ? "text" : "password"} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm new password" aria-label="Confirm new password" autoComplete="new-password" className={input} />
//           {password.length > 0 && (
//             <div className="flex items-center gap-1.5 px-2 text-zinc-500">
//               <Check className={`w-3.5 h-3.5 ${password.length >= 8 ? "text-emerald-400" : "text-zinc-600"}`} /> At least 8 characters
//               <Check className={`w-3.5 h-3.5 ml-3 ${password && password === confirm ? "text-emerald-400" : "text-zinc-600"}`} /> Passwords match
//             </div>
//           )}
//           <button type="submit" disabled={busy} className="w-full py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2">
//             {busy && <Loader2 className="w-4 h-4 animate-spin" />} Reset password &amp; sign in
//           </button>
//           <div className="text-center text-zinc-500">
//             Didn&apos;t get it? Check spam, or{" "}
//             <button type="button" disabled={cooldown > 0 || busy} onClick={() => void requestCode()} className="text-zinc-200 underline underline-offset-2 disabled:no-underline disabled:text-zinc-600 cursor-pointer">
//               {cooldown > 0 ? `resend in ${cooldown}s` : "send a new code"}
//             </button>
//           </div>
//         </form>
//       )}
//     </div>
//   );
// }

export {};
