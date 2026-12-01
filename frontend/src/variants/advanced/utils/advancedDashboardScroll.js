export function resetAdvancedDashboardAlertsScroll(contentElement) {
  if (contentElement) {
    contentElement.scrollTop = 0;
  }

  const shellContent = contentElement?.closest('.shared-app-shell-content');
  if (shellContent) {
    shellContent.scrollTop = 0;
  }

  const documentScroller = document.scrollingElement;
  if (documentScroller) {
    documentScroller.scrollTop = 0;
  } else {
    window.scrollTo(0, 0);
  }
}
