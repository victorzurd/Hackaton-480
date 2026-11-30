export {};

type CertificateDetails = {
  valido: boolean;
  estado: "valido" | "revocado" | "caducado" | "no_coincide";
  cursoTitulo?: string;
  fechaEmision?: string;
  /** null si el certificado no caduca. */
  fechaCaducidad?: string | null;
  /** Solo en la vista del propio alumno. */
  caducado?: boolean;
  codigo?: string;
  alumnoNombre?: string;
};

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) throw new Error(`Falta el elemento #${id}.`);
  return element as T;
};

const printMode = document.body.dataset.certificateMode === "print";
const search = new URLSearchParams(window.location.search);
const code = search.get("codigo") ?? "";

/** Deja solo los caracteres que puede tener un código de certificado (43; los antiguos admiten _ y -). */
function limpiarCodigo(valor: string): string {
  return valor.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 43);
}
const status = byId<HTMLParagraphElement>("certificate-status");
const course = byId<HTMLElement>("certificate-course");
const student = byId<HTMLElement>("certificate-student");
const date = byId<HTMLElement>("certificate-date");
const expiry = byId<HTMLElement>("certificate-expiry");
const reference = byId<HTMLElement>("certificate-code");
const note = byId<HTMLElement>("certificate-note");

function showError(message: string, title = "No encontramos el certificado"): void {
  if (printMode) {
    status.hidden = true;
    byId<HTMLElement>("certificate-error-copy").textContent = message;
    byId<HTMLElement>("certificate-error").hidden = false;
    return;
  }

  status.hidden = false;
  byId<HTMLElement>("verification-details").hidden = true;
  note.hidden = true;
  const mark = byId<HTMLElement>("verification-mark");
  mark.hidden = false;
  mark.textContent = "×";
  mark.classList.remove("verification-mark--success");
  mark.classList.add("verification-mark--invalid");
  status.classList.remove("verification-status--valid");
  status.classList.add("verification-status--invalid");
  byId<HTMLElement>("verification-title").textContent = title;
  status.textContent = message;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Fecha no disponible";
  return new Intl.DateTimeFormat("es-ES", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(parsed);
}

function renderNote(courseTitle: string): void {
  if (/cs50p|harvard/i.test(courseTitle)) {
    note.textContent = "Curso de demostración basado en materiales de CS50P. 480 Academy no está afiliada ni respaldada por Harvard.";
  } else {
    note.textContent = "Emitido por 480 Academy. Este certificado acredita la finalización de la formación descrita.";
  }
}

function renderVerifiedCertificate(result: CertificateDetails, name: string): void {
  const valid = result.valido === true && result.estado === "valido";
  const courseTitle = result.cursoTitulo ?? "";
  course.textContent = courseTitle;
  student.textContent = name;
  date.textContent = formatDate(result.fechaEmision ?? "");
  const expired = result.estado === "caducado" || result.caducado === true;
  expiry.textContent = result.fechaCaducidad
    ? `${expired ? "Caducó el " : ""}${formatDate(result.fechaCaducidad)}`
    : "Sin caducidad";
  reference.textContent = code;
  renderNote(courseTitle);

  if (!printMode) {
    byId<HTMLElement>("verification-details").hidden = false;
    note.hidden = false;
    const mark = byId<HTMLElement>("verification-mark");
    mark.hidden = false;
    mark.textContent = valid ? "✓" : "×";
    mark.classList.toggle("verification-mark--invalid", !valid);
    mark.classList.toggle("verification-mark--success", valid);
    status.classList.toggle("verification-status--valid", valid);
    status.classList.toggle("verification-status--invalid", !valid);
    byId<HTMLElement>("verification-title").textContent = valid
      ? "Certificado válido"
      : expired ? "Certificado caducado" : "Certificado revocado";
    status.textContent = valid
      ? "El código y el nombre coinciden con un certificado válido de 480 Academy."
      : expired
        ? `El código y el nombre coinciden, pero el certificado caducó el ${formatDate(result.fechaCaducidad ?? "")}.`
        : "El código y el nombre coinciden, pero el certificado está revocado.";
  }
}

async function loadOwnerCertificate(): Promise<void> {
  const courseId = search.get("curso");
  const accessToken = window.sessionStorage.getItem("480_access_token");
  if (!/^[A-Za-z0-9_-]{43}$/.test(code) || !courseId || !/^\d{1,19}$/.test(courseId)) {
    showError("El enlace no contiene los datos de un certificado válido.");
    return;
  }
  if (!accessToken) {
    showError("Inicia sesión en 480 Academy y vuelve a abrir tu certificado.");
    return;
  }

  try {
    const response = await fetch(`/api/courses/${encodeURIComponent(courseId)}/certificate`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({})) as Partial<CertificateDetails> & { error?: string };
    if (!response.ok || typeof result.alumnoNombre !== "string" || typeof result.cursoTitulo !== "string" || result.codigo !== code) {
      showError(result.error ?? "No se pudo encontrar el certificado de esta cuenta.");
      return;
    }
    if (result.estado !== "valido") {
      showError("Este certificado está revocado y ya no es válido.");
      return;
    }

    renderVerifiedCertificate(result as CertificateDetails, result.alumnoNombre);
    const verifyUrl = new URL("/verificar.html", window.location.origin);
    verifyUrl.searchParams.set("codigo", code);
    byId<HTMLAnchorElement>("certificate-verify-link").href = verifyUrl.toString();
    const qr = byId<HTMLImageElement>("certificate-qr");
    qr.src = `/api/certificates/qr/${encodeURIComponent(code)}.svg`;
    qr.addEventListener("error", () => {
      qr.hidden = true;
      status.hidden = false;
      status.textContent = "No se pudo preparar el código QR. El certificado se puede verificar con el código que aparece abajo.";
    }, { once: true });
    byId<HTMLElement>("certificate-card").hidden = false;
    byId<HTMLElement>("certificate-actions").hidden = false;
    status.hidden = true;
  } catch {
    showError("No se pudo cargar tu certificado. Comprueba la conexión e inténtalo de nuevo.");
  }
}

async function submitVerification(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const form = byId<HTMLFormElement>("certificate-verification-form");
  const button = byId<HTMLButtonElement>("certificate-verify-button");
  const codeInput = byId<HTMLInputElement>("certificate-code-input");
  const nameInput = byId<HTMLInputElement>("certificate-name-input");
  const submittedCode = codeInput.value.trim();
  const submittedName = nameInput.value.trim();
  if (!form.reportValidity()) return;

  button.disabled = true;
  status.hidden = false;
  status.classList.remove("verification-status--valid", "verification-status--invalid");
  status.textContent = "Comprobando el código y el nombre…";
  const mark = byId<HTMLElement>("verification-mark");
  mark.hidden = true;
  mark.classList.remove("verification-mark--success", "verification-mark--invalid");
  byId<HTMLElement>("verification-details").hidden = true;
  note.hidden = true;
  try {
    const response = await fetch("/api/certificates/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ codigo: submittedCode, nombre: submittedName }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({})) as Partial<CertificateDetails> & { error?: string };
    if (!response.ok) {
      showError(result.error ?? "No se pudo comprobar el certificado.");
      return;
    }
    if (result.estado === "no_coincide" || typeof result.cursoTitulo !== "string") {
      showError("El código y el nombre no coinciden con un certificado registrado.", "No válido");
      return;
    }
    renderVerifiedCertificate(result as CertificateDetails, submittedName);
  } catch {
    showError("No se pudo consultar el registro. Comprueba tu conexión e inténtalo de nuevo.");
  } finally {
    button.disabled = false;
  }
}

if (printMode) {
  byId<HTMLButtonElement>("certificate-print").addEventListener("click", () => window.print());
  void loadOwnerCertificate();
} else {
  const codeInput = byId<HTMLInputElement>("certificate-code-input");
  if (code) codeInput.value = limpiarCodigo(code);
  // Al pegar el código suelen colarse comillas o espacios (p. ej. copiándolo de un documento):
  // se quitan antes de cortar a 43 caracteres, para no perder el final del código.
  codeInput.addEventListener("input", () => {
    const limpio = limpiarCodigo(codeInput.value);
    if (limpio !== codeInput.value) codeInput.value = limpio;
  });
  byId<HTMLFormElement>("certificate-verification-form").addEventListener("submit", (event) => void submitVerification(event));
}
