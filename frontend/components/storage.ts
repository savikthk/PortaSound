type Setting = "cart" | "palette" | "face";

// Keep existing carts and theme preferences across the store rename.
export function readSetting(name: Setting) {
  try {
    const current = localStorage.getItem("portasound-" + name);
    if (current !== null || name === "face") return current;
    const previous = localStorage.getItem("takt-" + name);
    if (previous !== null) writeSetting(name, previous);
    return previous;
  } catch {
    return null;
  }
}

export function writeSetting(name: Setting, value: string) {
  try {
    localStorage.setItem("portasound-" + name, value);
    if (name !== "face") localStorage.removeItem("takt-" + name);
  } catch {
    // Storage can be unavailable or full. Keep the current session usable.
  }
}
