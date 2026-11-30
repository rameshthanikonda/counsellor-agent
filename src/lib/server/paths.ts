import "server-only";
import os from "os";
import path from "path";

/** True on serverless hosts (Netlify, Vercel, AWS Lambda), where the app folder is read-only. */
export const isServerless = () => Boolean(process.env.NETLIFY || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT);

/** Writable folder for local caches and the file store: DATA_DIR, else ./.data locally, else /tmp on serverless. */
export const writableDataDir = () =>
  process.env.DATA_DIR?.trim() || (isServerless() ? path.join(os.tmpdir(), "cc-data") : path.join(/* turbopackIgnore: true */ process.cwd(), ".data"));
