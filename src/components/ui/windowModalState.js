let openWindowModalCount = 0;

export function incrementOpenWindowModals() {
  openWindowModalCount += 1;
  return openWindowModalCount;
}

export function decrementOpenWindowModals() {
  openWindowModalCount = Math.max(0, openWindowModalCount - 1);
  return openWindowModalCount;
}

export function getOpenWindowModalCount() {
  return openWindowModalCount;
}

export function hasOpenWindowModal() {
  return openWindowModalCount > 0;
}

export function resetOpenWindowModalCount() {
  openWindowModalCount = 0;
}
