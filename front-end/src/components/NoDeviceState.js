// Intentionally renders nothing. The app keeps each page's own layout visible
// when the ESP32 is disconnected instead of replacing it with a connection screen.
export default function NoDeviceState() {
  return null;
}
