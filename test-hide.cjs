const { app, BrowserWindow, Menu } = require('electron');
app.whenReady().then(() => {
  const win = new BrowserWindow({ show: true });
  setTimeout(() => {
    Menu.sendActionToFirstResponder('hide:');
    console.log('App hidden via Menu action');
    setTimeout(() => app.quit(), 2000);
  }, 2000);
});
