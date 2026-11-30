"use client";

import { useEffect } from "react";
import { installErrorReporting } from "@/lib/error-reporter";

/** Mounted once in the root layout: turns on browser error tracking. */
export default function ErrorReporter() {
  useEffect(() => installErrorReporting(), []);
  return null;
}
