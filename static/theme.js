// Sayfa çizilmeden önce çalışır; açılışta beyaz ekran parlamasını engeller. Varsayılan her zaman koyudur.
(function () {
  let theme = null;
  try { theme = localStorage.getItem("beyin-tema"); } catch { /* depolama kapalı */ }
  if (theme !== "light") theme = "dark";
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#131311" : "#eceae7";
})();
