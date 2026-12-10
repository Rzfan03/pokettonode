document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = document.querySelector("#login-token").value;
  const error = document.querySelector("#login-error");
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
    error.hidden = false;
    document.querySelector("#login-token").select();
  }
});
