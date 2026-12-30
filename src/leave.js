// "Leave this screen?" - a screen with unsaved work (New semester) sets a question; the app's Back arrow and links ask it.
let guard = null;
export const setLeaveGuard = fn => { guard = fn; };
export const okToLeave = () => !guard || guard();
