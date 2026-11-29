export type VideoQuizOption = {
  value: string;
  text: string;
};

export type VideoQuizGrade = {
  answer: Record<string, unknown>;
  correct: boolean;
};

export class InvalidVideoQuizAnswerError extends Error {}
export class InvalidVideoQuizQuestionError extends Error {}

type JsonRecord = Record<string, unknown>;
type Item = { id: string; texto: string };
type Blank = { id: string; marcador: string };
type Pair = { izquierdaId: string; derechaId: string };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, error: Error, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) throw error;
  return value;
}

function readId(value: unknown, error: Error): string {
  const id = readString(value, error);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) throw error;
  return id;
}

function readItems(configuration: unknown, key: string): Item[] {
  if (!isRecord(configuration) || !Array.isArray(configuration[key])) {
    throw new InvalidVideoQuizQuestionError("La configuración de la pregunta no es válida.");
  }
  const items = configuration[key].map((item: unknown) => {
    if (!isRecord(item)) throw new InvalidVideoQuizQuestionError("Un elemento de la pregunta no es válido.");
    return {
      id: readId(item.id, new InvalidVideoQuizQuestionError("El identificador del elemento no es válido.")),
      texto: readString(item.texto, new InvalidVideoQuizQuestionError("El texto del elemento no es válido.")),
    };
  });
  if (items.length < 2 || new Set(items.map((item) => item.id)).size !== items.length) {
    throw new InvalidVideoQuizQuestionError("La pregunta necesita al menos dos elementos con identificadores únicos.");
  }
  return items;
}

function readBlanks(configuration: unknown): { plantilla: string; huecos: Blank[] } {
  if (!isRecord(configuration) || !Array.isArray(configuration.huecos)) {
    throw new InvalidVideoQuizQuestionError("La configuración de completar espacios no es válida.");
  }
  const plantilla = readString(
    configuration.plantilla,
    new InvalidVideoQuizQuestionError("La plantilla de completar espacios no es válida."),
  );
  const huecos = configuration.huecos.map((blank: unknown) => {
    if (!isRecord(blank)) throw new InvalidVideoQuizQuestionError("Un espacio no es válido.");
    return {
      id: readId(blank.id, new InvalidVideoQuizQuestionError("El identificador del espacio no es válido.")),
      marcador: readString(
        blank.marcador,
        new InvalidVideoQuizQuestionError("El marcador del espacio no es válido."),
        true,
      ),
    };
  });
  if (!huecos.length || new Set(huecos.map((blank) => blank.id)).size !== huecos.length) {
    throw new InvalidVideoQuizQuestionError("La pregunta necesita espacios con identificadores únicos.");
  }
  return { plantilla, huecos };
}

function validateOptions(type: string, options: VideoQuizOption[]): void {
  if (type !== "opcion_multiple" && type !== "verdadero_falso") return;
  if (
    options.some((option) => !option.value || !option.text.trim()) ||
    new Set(options.map((option) => option.value)).size !== options.length
  ) {
    throw new InvalidVideoQuizQuestionError("Las opciones de la pregunta no son válidas.");
  }
  if (type === "opcion_multiple" && options.length < 2) {
    throw new InvalidVideoQuizQuestionError("La opción múltiple necesita al menos dos opciones.");
  }
  if (
    type === "verdadero_falso" &&
    (options.length !== 2 || !options.some((option) => option.value === "verdadero") ||
      !options.some((option) => option.value === "falso"))
  ) {
    throw new InvalidVideoQuizQuestionError("Verdadero/falso necesita las opciones verdadero y falso.");
  }
}

export function publicVideoQuestionConfiguration(
  type: string,
  configuration: unknown,
  options: VideoQuizOption[],
): unknown {
  validateOptions(type, options);
  switch (type) {
    case "opcion_multiple":
    case "verdadero_falso":
      return null;
    case "asociacion":
      return {
        elementosIzquierda: readItems(configuration, "elementosIzquierda"),
        elementosDerecha: readItems(configuration, "elementosDerecha"),
      };
    case "ordenar":
      return { elementos: readItems(configuration, "elementos") };
    case "completar_espacios":
      return readBlanks(configuration);
    default:
      throw new InvalidVideoQuizQuestionError("El tipo de interacción no está soportado.");
  }
}

function readPairs(value: unknown, error: Error): Pair[] {
  if (!Array.isArray(value)) throw error;
  return value.map((pair: unknown) => {
    if (!isRecord(pair)) throw error;
    return {
      izquierdaId: readId(pair.izquierdaId, error),
      derechaId: readId(pair.derechaId, error),
    };
  });
}

function validBijection(pairs: Pair[], left: Item[], right: Item[]): boolean {
  const leftIds = new Set(left.map((item) => item.id));
  const rightIds = new Set(right.map((item) => item.id));
  return pairs.length === left.length && left.length === right.length &&
    pairs.every((pair) => leftIds.has(pair.izquierdaId) && rightIds.has(pair.derechaId)) &&
    new Set(pairs.map((pair) => pair.izquierdaId)).size === pairs.length &&
    new Set(pairs.map((pair) => pair.derechaId)).size === pairs.length;
}

function readIdList(value: unknown, error: Error): string[] {
  if (!Array.isArray(value)) throw error;
  return value.map((id: unknown) => readId(id, error));
}

function isPermutation(values: string[], expectedIds: string[]): boolean {
  return values.length === expectedIds.length &&
    new Set(values).size === values.length &&
    values.every((value) => expectedIds.includes(value));
}

function normalizeText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("es");
}

export function gradeVideoAnswer(
  type: string,
  configuration: unknown,
  correctAnswer: unknown,
  options: VideoQuizOption[],
  submitted: unknown,
): VideoQuizGrade {
  publicVideoQuestionConfiguration(type, configuration, options);
  if (!isRecord(submitted)) throw new InvalidVideoQuizAnswerError("La respuesta debe ser un objeto.");
  if (!isRecord(correctAnswer)) {
    throw new InvalidVideoQuizQuestionError("La respuesta correcta almacenada no es válida.");
  }

  switch (type) {
    case "opcion_multiple":
    case "verdadero_falso": {
      const value = readString(submitted.valor, new InvalidVideoQuizAnswerError("Selecciona una opción."));
      const expected = readString(
        correctAnswer.valor,
        new InvalidVideoQuizQuestionError("La opción correcta almacenada no es válida."),
      );
      if (!options.some((option) => option.value === expected)) {
        throw new InvalidVideoQuizQuestionError("La pregunta contiene una opción no válida.");
      }
      if (!options.some((option) => option.value === value)) {
        throw new InvalidVideoQuizAnswerError("La opción seleccionada no pertenece a la pregunta.");
      }
      return { answer: { valor: value }, correct: value === expected };
    }
    case "asociacion": {
      const left = readItems(configuration, "elementosIzquierda");
      const right = readItems(configuration, "elementosDerecha");
      const expected = readPairs(correctAnswer.parejas, new InvalidVideoQuizQuestionError("Las parejas correctas no son válidas."));
      const actual = readPairs(submitted.parejas, new InvalidVideoQuizAnswerError("Envía todas las parejas."));
      if (!validBijection(expected, left, right)) {
        throw new InvalidVideoQuizQuestionError("La clave de parejas no coincide con los elementos.");
      }
      if (!validBijection(actual, left, right)) {
        throw new InvalidVideoQuizAnswerError("Cada elemento debe aparecer exactamente en una pareja válida.");
      }
      const expectedMap = new Map(expected.map((pair) => [pair.izquierdaId, pair.derechaId]));
      const actualMap = new Map(actual.map((pair) => [pair.izquierdaId, pair.derechaId]));
      const normalizedPairs = left.map((item) => ({
        izquierdaId: item.id,
        derechaId: actualMap.get(item.id)!,
      }));
      return {
        answer: { parejas: normalizedPairs },
        correct: expectedMap.size === actualMap.size &&
          [...expectedMap].every(([leftId, rightId]) => actualMap.get(leftId) === rightId),
      };
    }
    case "ordenar": {
      const elements = readItems(configuration, "elementos");
      const expected = readIdList(
        correctAnswer.orden,
        new InvalidVideoQuizQuestionError("El orden correcto almacenado no es válido."),
      );
      const actual = readIdList(
        submitted.orden,
        new InvalidVideoQuizAnswerError("Envía el orden de los elementos."),
      );
      const ids = elements.map((item) => item.id);
      if (!isPermutation(expected, ids)) {
        throw new InvalidVideoQuizQuestionError("La clave de orden no coincide con los elementos.");
      }
      if (!isPermutation(actual, ids)) {
        throw new InvalidVideoQuizAnswerError("El orden debe incluir cada elemento exactamente una vez.");
      }
      return { answer: { orden: actual }, correct: actual.every((id, index) => id === expected[index]) };
    }
    case "completar_espacios": {
      const { huecos } = readBlanks(configuration);
      const expected = correctAnswer.huecos;
      const actual = submitted.huecos;
      if (!isRecord(expected)) {
        throw new InvalidVideoQuizQuestionError("Las respuestas de los espacios no son válidas.");
      }
      if (!isRecord(actual)) {
        throw new InvalidVideoQuizAnswerError("Envía una respuesta para cada espacio.");
      }
      const ids = huecos.map((blank) => blank.id);
      if (Object.keys(expected).length !== ids.length || Object.keys(actual).length !== ids.length ||
          ids.some((id) => !Object.hasOwn(expected, id) || !Object.hasOwn(actual, id))) {
        throw new InvalidVideoQuizAnswerError("La respuesta debe incluir exactamente los espacios de la pregunta.");
      }
      const normalizedAnswer: Record<string, unknown> = {};
      let correct = true;
      for (const id of ids) {
        const accepted = expected[id];
        if (!Array.isArray(accepted) || accepted.length === 0 ||
            accepted.some((item: unknown) => typeof item !== "string" || !normalizeText(item))) {
          throw new InvalidVideoQuizQuestionError("La clave de un espacio no es válida.");
        }
        const value = readString(actual[id], new InvalidVideoQuizAnswerError("Cada espacio debe contener texto."), true);
        const normalized = normalizeText(value);
        normalizedAnswer[id] = value;
        if (!accepted.some((item: string) => normalizeText(item) === normalized)) correct = false;
      }
      return { answer: { huecos: normalizedAnswer }, correct };
    }
    default:
      throw new InvalidVideoQuizQuestionError("El tipo de interacción no está soportado.");
  }
}
