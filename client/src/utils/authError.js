export function getAuthErrorMessage(error, action = "login") {
  const status = Number(error?.status);

  if (status === 401) {
    return "Invalid email or password. Check your details and try again.";
  }
  if (status === 409) {
    return "An account with this email already exists. Sign in or use another email.";
  }
  if (status === 404) {
    return action === "login"
      ? "The login service was not found. Check the server configuration and try again."
      : "The registration service was not found. Check the server configuration and try again.";
  }
  if (status === 503 && action === "login") {
    return error?.message ||
      "Administrator sign-in is unavailable while PostgreSQL is disconnected. Local employee accounts can still sign in.";
  }
  if (status >= 500) {
    return "A server error occurred. Please try again later.";
  }

  return error?.message || (
    action === "login"
      ? "Login failed. Please try again."
      : "Registration failed. Please try again."
  );
}
