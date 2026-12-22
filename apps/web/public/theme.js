// Runs before first paint so a dark theme never flashes white. External file: the page has no inline script.
(function () {
  try {
    var theme = JSON.parse(localStorage.getItem('threadbuz.appearance.v1') || '{}').theme;
    if (theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
  } catch (error) {}
})();
