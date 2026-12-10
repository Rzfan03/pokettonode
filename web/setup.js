const setupError = document.querySelector("#setup-error");

document.querySelector("#setup-host").textContent = location.host;

document.querySelectorAll("[data-eye]").forEach((eye) => {
  eye.addEventListener("click", () => {
    const input = document.querySelector(`#${eye.dataset.eye}`);
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    eye.setAttribute("aria-pressed", String(!showing));
    eye.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    eye.querySelector("i").className = showing ? "fa-solid fa-eye" : "fa-solid fa-eye-slash";
    input.focus();
  });
});

document.querySelector("#setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = document.querySelector("#setup-username").value.trim();
  const password = document.querySelector("#setup-password").value;
  const confirm = document.querySelector("#setup-confirm").value;
  const showError = (text) => {
    setupError.textContent = text;
    setupError.hidden = false;
  };
  if (password !== confirm) {
    showError("Passwords do not match.");
    return;
  }
  try {
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Could not create the account.");
    location.href = "/";
  } catch (error) {
    showError(error.message || "Could not create the account.");
  }
});
