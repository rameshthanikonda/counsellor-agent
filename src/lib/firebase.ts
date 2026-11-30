import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type Unsubscribe,
  type User,
} from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export function isFirebaseConfigured(): boolean {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain);
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

export function getFirebaseAuth(): Auth | null {
  if (!isFirebaseConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  return cachedAuth;
}

export async function signInWithGooglePopup(): Promise<{
  user: User;
  accessToken?: string;
} | null> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error("FIREBASE_NOT_CONFIGURED");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    return {
      user: result.user,
      accessToken: credential?.accessToken,
    };
  } catch (error: unknown) {
    const fbError = error as { code?: string; message?: string };
    if (fbError?.code === "auth/popup-blocked") {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw new Error(friendlyGoogleError(fbError?.code, fbError?.message));
  }
}

export async function startFirebaseGoogleRedirect(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error("FIREBASE_NOT_CONFIGURED");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await signInWithRedirect(auth, provider);
}

export async function consumeFirebaseRedirectResult(): Promise<{
  user: User;
  accessToken?: string;
} | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;

  try {
    const result = await getRedirectResult(auth);
    if (!result) return null;
    const credential = GoogleAuthProvider.credentialFromResult(result);
    return {
      user: result.user,
      accessToken: credential?.accessToken,
    };
  } catch (error: unknown) {
    const fbError = error as {
      code?: string;
      message?: string;
      customData?: { email?: string };
    };
    if (error && typeof error === "object") {
      try {
        GoogleAuthProvider.credentialFromError(error as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]);
      } catch {
        // Ignore credential extraction error
      }
    }
    throw new Error(friendlyGoogleError(fbError?.code, fbError?.message));
  }
}

/** Plain-English messages for Google sign-in problems (never a raw Firebase code). */
export function friendlyGoogleError(code?: string, message?: string): string {
  switch (code) {
    case "auth/unauthorized-domain":
      return "Google sign-in isn't enabled for this website address yet. Please log in with your email and password below for now.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
    case "auth/user-cancelled":
      return "Google sign-in was closed before it finished. Please try again.";
    case "auth/network-request-failed":
      return "Couldn't reach Google. Check your internet connection and try again.";
    case "auth/operation-not-allowed":
      return "Google sign-in is switched off for this app. Please log in with your email and password below.";
    case "auth/too-many-requests":
      return "Too many sign-in attempts. Please wait a minute and try again.";
    default:
      return message && !/firebase|auth\//i.test(message)
        ? message
        : "Google sign-in didn't work this time. Please try again, or log in with your email and password below.";
  }
}

export async function signOutFirebase(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (user: User | null) => void
): Unsubscribe {
  const auth = getFirebaseAuth();
  if (!auth) return () => {};
  return onAuthStateChanged(auth, callback);
}
