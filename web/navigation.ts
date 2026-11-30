type NavItem = { id: "home" | "tutor" | "profile" | "certificates"; label: string; href: string; path: string };

const SVG_NS = "http://www.w3.org/2000/svg";
const ITEMS: NavItem[] = [
  { id: "home", label: "Inicio", href: "/cursos.html", path: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6" },
  { id: "tutor", label: "Tutor IA", href: "/tutor.html", path: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm7 12 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" },
  { id: "profile", label: "Perfil", href: "/perfil.html", path: "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" },
  { id: "certificates", label: "Verificar certificado", href: "/verificar.html", path: "M7 3h8l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M9 14l2 2 4-4" },
];

function currentSection(): NavItem["id"] {
  const page = document.body.dataset.page;
  if (page === "tutor") return "tutor";
  if (page === "perfil") return "profile";
  if (page === "verificar-certificado") return "certificates";
  return "home";
}

function icon(pathData: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function createLink(item: NavItem, mobile = false): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = mobile ? "app-mobile-menu__link" : "app-navigation__link";
  link.href = item.href;
  link.append(icon(item.path));
  const label = document.createElement("span");
  label.textContent = item.label;
  link.append(label);
  if (item.id === currentSection()) {
    link.classList.add("is-active");
    link.setAttribute("aria-current", "page");
  }
  return link;
}

const header = document.querySelector<HTMLElement>(".topbar__inner");
if (header && !header.querySelector(".app-navigation")) {
  const navigation = document.createElement("nav");
  navigation.className = "app-navigation";
  navigation.setAttribute("aria-label", "Navegación principal");
  for (const item of ITEMS) navigation.append(createLink(item));
  header.append(navigation);
}

if (header && !header.querySelector(".app-mobile-menu")) {
  const mobileMenu = document.createElement("div");
  mobileMenu.className = "app-mobile-menu";

  const toggle = document.createElement("button");
  toggle.className = "app-mobile-menu__toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "app-mobile-menu-panel");
  toggle.append(icon("M4 6h16M4 12h16M4 18h16"));
  const toggleLabel = document.createElement("span");
  toggleLabel.textContent = "Menú";
  toggle.append(toggleLabel);

  const panel = document.createElement("nav");
  panel.className = "app-mobile-menu__panel";
  panel.id = "app-mobile-menu-panel";
  panel.setAttribute("aria-label", "Navegación principal");
  panel.hidden = true;
  for (const item of ITEMS) {
    const link = createLink(item, true);
    link.addEventListener("click", () => {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    });
    panel.append(link);
  }

  const closeMenu = (returnFocus = false): void => {
    if (panel.hidden) return;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (returnFocus) toggle.focus();
  };

  toggle.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) panel.querySelector<HTMLAnchorElement>("a")?.focus();
  });
  document.addEventListener("click", (event) => {
    if (event.target instanceof Node && !mobileMenu.contains(event.target)) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    closeMenu(true);
  });

  mobileMenu.append(toggle, panel);
  header.append(mobileMenu);
}

export {};
