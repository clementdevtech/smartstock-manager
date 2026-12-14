import { api } from "../utils/api";

export const getBiometricEligibility = () =>
  api("/api/auth/biometric-eligibility", "GET");

export const getEmployeeBiometricPolicy = () =>
  api("/api/auth/employee-biometric-policy", "GET");

export const updateEmployeeBiometricPolicy = (policy) =>
  api("/api/auth/employee-biometric-policy", "PUT", policy);
