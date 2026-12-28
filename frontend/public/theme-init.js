// Apply the saved appearance before first paint to avoid a theme flash.
try {
  if (localStorage.getItem("reporadar-theme") === "paper") {
    document.documentElement.classList.remove("dark");
  }
} catch (e) {
  // Storage can be blocked; keep the default appearance.
}
