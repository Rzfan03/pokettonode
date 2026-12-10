const userInput = document.querySelector("#login-username");
const passInput = document.querySelector("#login-password");
const loginError = document.querySelector("#login-error");
const userRow = document.querySelector("#login-username-row");
const modeToggle = document.querySelector("#login-mode-toggle");
let tokenMode = false;

document.querySelector("#login-host").textContent = location.host;

const eye = document.querySelector("#login-eye");
eye.addEventListener("click", () => {
  const showing = passInput.type === "text";
  passInput.type = showing ? "password" : "text";
  eye.setAttribute("aria-pressed", String(!showing));
  eye.setAttribute("aria-label", showing ? "Show password" : "Hide password");
  eye.querySelector("i").className = showing ? "fa-solid fa-eye" : "fa-solid fa-eye-slash";
  passInput.focus();
});

const loginNote = document.querySelector("#login-note");
const passwordLabel = document.querySelector("#login-password-label");

modeToggle.addEventListener("click", () => {
  tokenMode = !tokenMode;
  loginNote.textContent = tokenMode ? "Sign in with the server token" : "Sign in to this server";
  passwordLabel.textContent = tokenMode ? "Server token" : "Password";
  userRow.hidden = tokenMode;
  passInput.placeholder = tokenMode ? "Server token" : "Password";
  passInput.setAttribute("aria-label", tokenMode ? "Server token" : "Password");
  modeToggle.textContent = tokenMode ? "Use account sign-in instead" : "Sign in with token instead";
  loginError.hidden = true;
  (tokenMode ? passInput : userInput).focus();
});

[userInput, passInput].forEach((input) => input.addEventListener("input", () => { loginError.hidden = true; }));

(async () => {
  let mode = "password";
  try {
    mode = (await (await fetch("/api/auth-info")).json()).mode;
  } catch { /* default to the account form */ }
  if (mode === "setup") {
    location.replace("/setup.html");
    return;
  }
  if (mode === "open") {
    location.replace("/");
    return;
  }
  userRow.hidden = false;
  modeToggle.hidden = false;
  userInput.focus();
})();

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = tokenMode
    ? { token: passInput.value }
    : { username: userInput.value.trim(), password: passInput.value };
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("rejected");
    const next = new URLSearchParams(location.search).get("next");
    location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  } catch {
    loginError.textContent = tokenMode ? "Wrong token. Try again." : "Wrong username or password. Try again.";
    loginError.hidden = false;
    (tokenMode ? passInput : userInput).select();
  }
});
