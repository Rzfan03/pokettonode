const tokenInput = document.querySelector("#login-token");
const loginError = document.querySelector("#login-error");

document.querySelector("#login-host").textContent = location.host;

const eye = document.querySelector("#login-eye");
eye.addEventListener("click", () => {
  const showing = tokenInput.type === "text";
  tokenInput.type = showing ? "password" : "text";
  eye.setAttribute("aria-pressed", String(!showing));
  eye.setAttribute("aria-label", showing ? "Show token" : "Hide token");
  eye.querySelector("i").className = showing ? "fa-solid fa-eye" : "fa-solid fa-eye-slash";
  tokenInput.focus();
});

tokenInput.addEventListener("input", () => { loginError.hidden = true; });

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = tokenInput.value;
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) throw new Error("rejected");
    const next = new URLSearchParams(location.search).get("next");
    location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  } catch {
    loginError.hidden = false;
    tokenInput.select();
  }
});
