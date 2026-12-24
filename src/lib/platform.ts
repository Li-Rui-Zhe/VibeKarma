const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
export const IS_MACOS = /Macintosh|Mac OS X/i.test(userAgent);
export const platformName = IS_MACOS ? "macOS" : /Windows/i.test(userAgent) ? "Windows" : "其他";
