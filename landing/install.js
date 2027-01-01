const tabs = [...document.querySelectorAll(".install-tab")];
const panels = [...document.querySelectorAll(".install-panel")];

function platformFromBrowser() {
  const value = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (value.includes("win")) return "windows";
  if (value.includes("linux") && !value.includes("android")) return "linux";
  return "macos";
}

function selectTab(id) {
  for (const tab of tabs) {
    const selected = tab.id === `tab-${id}`;
    tab.setAttribute("aria-selected", selected ? "true" : "false");
    tab.tabIndex = selected ? 0 : -1;
  }
  for (const panel of panels) {
    panel.hidden = panel.id !== `panel-${id}`;
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab.id.replace("tab-", "")));
  tab.addEventListener("keydown", (event) => {
    const index = tabs.indexOf(tab);
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : (index - 1 + tabs.length) % tabs.length;
    tabs[next].focus();
    selectTab(tabs[next].id.replace("tab-", ""));
  });
}

selectTab(platformFromBrowser());
