module.exports = ({ config }) => ({
  ...config,
  icon: './assets/icon.png',
  android: {
    ...config.android,
    adaptiveIcon: {
      ...config.android?.adaptiveIcon,
      foregroundImage: './assets/icon.png',
      backgroundColor: '#0E1621',
    },
  },
});
