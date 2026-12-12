const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const assetsDir = path.join(__dirname, 'assets');
  const iconPath = path.join(assetsDir, 'icon.png');
  const encodedIconPath = path.join(assetsDir, 'icon.png.b64');

  // Materialize the committed PNG source before Expo reads the native app icon.
  if (!fs.existsSync(iconPath)) {
    fs.mkdirSync(assetsDir, { recursive: true });
    const encoded = fs.readFileSync(encodedIconPath, 'utf8').trim();
    fs.writeFileSync(iconPath, Buffer.from(encoded, 'base64'));
  }

  return {
    ...config,
    icon: './assets/icon.png',
    android: {
      ...config.android,
      adaptiveIcon: {
        ...config.android?.adaptiveIcon,
        foregroundImage: './assets/icon.png',
        backgroundColor: '#0A2337',
      },
    },
  };
};
