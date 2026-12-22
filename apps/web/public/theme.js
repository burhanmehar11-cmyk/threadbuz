// Runs before first paint, so a dark theme never flashes white and an account page never flashes plum. External file: the page has no inline script.
(function () {
  if (!/^\/(w|open)(\/|$)/.test(location.pathname)) document.documentElement.classList.add('front');
  try {
    var theme = JSON.parse(localStorage.getItem('threadbuz.appearance.v1') || '{}').theme;
    if (theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
  } catch (error) {}
})();
