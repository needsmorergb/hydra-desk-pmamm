// Buffer must exist before the Solana libs load: polyfill first, then load the app.
import "./polyfills";
import("./app");
