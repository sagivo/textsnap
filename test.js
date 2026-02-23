const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const win = new BrowserWindow({ show: true });
  setTimeout(() => {
    app.hide();
    console.log('App hidden');
    setTimeout(() => app.quit(), 2000);
  }, 2000);
});
