# AquaSense mobile app

This Expo app monitors device-scoped sensor readings, offline history, and filtration cycles.
See the [AquaSense setup and deployment runbook](../AQUASENSE_SETUP.md) for provisioning,
firmware, calibration limitations, and deployment checks. NTU remains unavailable until
the conversion is validated against known reference solutions.

This app uses [Expo](https://expo.dev).

## Sensor data display

AquaSense displays real ADC readings from the physical SEN0189 sensor and calculates a relative clarity percentage from the configured ADC reference points. NTU is deliberately disabled until the sensor is validated against traceable NTU reference solutions. Raw ADC values are not NTU and must never be presented as a drinking-water safety result.

## Current offline Android mode

The current app entry point uses the local ESP32 Wi-Fi access point and stores reading history on the phone with AsyncStorage. Connect the phone directly to the AquaSense-ESP32 hotspot; no home router or internet connection is required for live local monitoring. Android 10 or newer is required for the app's direct Wi-Fi connection module. The firmware retains legacy BLE/cloud code for compatibility, so this does not mean every legacy integration has been removed.

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **src/app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **example** directory and create a blank **src/app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
