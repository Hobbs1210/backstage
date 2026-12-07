const form = document.querySelector("form");
const summary = document.getElementById("summary");
const feedback = document.getElementById("feedback");
form.addEventListener("submit", event => {
  event.preventDefault();
  if (!summary.value.trim()) {
    feedback.textContent = "Enter a summary before sending.";
    summary.setAttribute("aria-invalid", "true");
    summary.focus();
    return;
  }
  location.assign("../pages/confirmation.html");
});
