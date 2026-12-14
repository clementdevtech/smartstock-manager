import { Capacitor, registerPlugin } from "@capacitor/core";

const BiometricAuth = registerPlugin("BiometricAuth");

export function isAndroidApp() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function getBiometricStatus() {
  if (!isAndroidApp()) return { available: false, hasCredential: false };
  return BiometricAuth.status();
}

export async function enableBiometricQuickSignIn(token) {
  return BiometricAuth.enable({ token });
}

export async function authenticateBiometricQuickSignIn() {
  return BiometricAuth.authenticate();
}

export async function clearBiometricQuickSignIn() {
  if (isAndroidApp()) await BiometricAuth.clear();
}
