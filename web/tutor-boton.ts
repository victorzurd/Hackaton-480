/**
 * Botón flotante «Tutor IA», visible en todas las pantallas con sesión iniciada.
 *
 * Cada página solo tiene que cargar este script. Pasa al tutor el curso y la lección
 * que conozca la página; si no conoce ninguno, el servidor elige el módulo por el que
 * va el alumno.
 */
import { crearMascota } from "./mascota.js";

const ES_ID = /^\d{1,19}$/;

function sesionIniciada(): boolean {
  try {
    return Boolean(window.sessionStorage.getItem("480_access_token"));
  } catch {
    return false;
  }
}

function destino(): string {
  const params = new URLSearchParams(window.location.search);
  const pagina = document.body.dataset.page;
  const curso = pagina === "curso" ? params.get("id") : params.get("curso");
  const contenido = pagina === "leccion" ? params.get("contenido") : null;

  const datos = new URLSearchParams();
  if (curso && ES_ID.test(curso)) datos.set("curso", curso);
  if (contenido && ES_ID.test(contenido)) datos.set("contenido", contenido);
  const consulta = datos.toString();
  return `/tutor.html${consulta ? `?${consulta}` : ""}`;
}

function crearBoton(): void {
  if (document.body.dataset.page === "tutor" || !sesionIniciada()) return;
  if (document.querySelector(".tutor-fab")) return;

  for (const hoja of ["/mascota.css", "/tutor-boton.css"]) {
    const estilos = document.createElement("link");
    estilos.rel = "stylesheet";
    estilos.href = hoja;
    document.head.append(estilos);
  }

  const enlace = document.createElement("a");
  enlace.className = "tutor-fab";
  enlace.href = destino();
  enlace.setAttribute("aria-label", "Abrir el Tutor IA");

  const icono = crearMascota("tutor-fab__mascota");

  const texto = document.createElement("span");
  texto.textContent = "Tutor IA";

  enlace.append(icono, texto);
  document.body.append(enlace);
  document.body.classList.add("con-tutor-fab");
}

// Si la página guarda la sesión más tarde (al iniciar sesión), también aparece.
crearBoton();
window.addEventListener("pageshow", crearBoton);
document.addEventListener("visibilitychange", crearBoton);
