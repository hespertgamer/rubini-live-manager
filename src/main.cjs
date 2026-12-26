import('./desktop.js').catch((error) => {
  console.error(error);
  require('electron').app.quit();
});
