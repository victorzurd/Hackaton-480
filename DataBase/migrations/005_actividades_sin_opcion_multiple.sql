-- Sustituye las opciones de respuesta por actividades de proceso y asociación.
-- Los identificadores de destinos son deliberadamente opacos: el cliente no
-- recibe la relación correcta y el servidor sigue siendo quien evalúa.
-- Solo transforma vínculos no originales del seed de CS50P; preserva el repaso original.
WITH plantillas(modulo, orden, enunciado, concepto, explicacion, modo, elementos, respuesta) AS (
  VALUES
  ('Funciones y variables', 1, 'Ordena los pasos para llamar a una función y mostrar su resultado.', 'Llamada de función', 'Define la función antes de llamarla. Después puedes mostrar el valor que devuelve.', 'ordenar',
   '[{"id":"s3","texto":"Mostrar el resultado de la llamada"},{"id":"s1","texto":"Definir la función con sus parámetros"},{"id":"s2","texto":"Llamarla pasando los argumentos"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Funciones y variables', 2, 'Relaciona cada concepto de una función con lo que representa.', 'Parámetros y retorno', 'Los parámetros reciben los argumentos; return devuelve un valor y print lo muestra.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"Parámetro"},{"id":"c2","texto":"Argumento"},{"id":"c3","texto":"return"},{"id":"c4","texto":"print"}],"destinos":[{"id":"d3","texto":"Muestra un valor en pantalla"},{"id":"d1","texto":"Nombre que recibe un valor en la definición"},{"id":"d4","texto":"Entrega un valor a quien llamó la función"},{"id":"d2","texto":"Valor que se pasa al llamar la función"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d4","c4":"d3"}}'::jsonb),
  ('Condicionales', 1, 'Ordena cómo decide Python qué rama de una condición ejecutar.', 'Ramas condicionales', 'Python evalúa las condiciones en orden; si ninguna se cumple, puede ejecutar else.', 'ordenar',
   '[{"id":"s2","texto":"Evaluar la condición de if"},{"id":"s4","texto":"Ejecutar else si ninguna condición se cumple"},{"id":"s1","texto":"Escribir la condición que se quiere comprobar"},{"id":"s3","texto":"Comprobar elif si la rama anterior no se cumple"}]'::jsonb,
   '{"orden":["s1","s2","s3","s4"]}'::jsonb),
  ('Condicionales', 2, 'Relaciona cada palabra u operador con su función.', 'Condiciones y comparación', 'if inicia una condición, elif añade otra alternativa, else cubre el resto y == compara igualdad.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"if"},{"id":"c2","texto":"elif"},{"id":"c3","texto":"else"},{"id":"c4","texto":"=="}],"destinos":[{"id":"d2","texto":"Añade una condición alternativa"},{"id":"d4","texto":"Compara si dos valores son iguales"},{"id":"d1","texto":"Inicia una rama condicional"},{"id":"d3","texto":"Se ejecuta si no se cumple ninguna rama anterior"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3","c4":"d4"}}'::jsonb),
  ('Bucles', 1, 'Ordena el flujo de un bucle for que recorre una secuencia.', 'Bucle for', 'for toma el siguiente elemento, ejecuta el bloque y termina cuando no quedan elementos.', 'ordenar',
   '[{"id":"s3","texto":"Ejecutar las instrucciones del bloque"},{"id":"s1","texto":"Elegir la secuencia que se va a recorrer"},{"id":"s4","texto":"Continuar con el siguiente elemento o terminar"},{"id":"s2","texto":"Asignar el elemento actual a la variable del bucle"}]'::jsonb,
   '{"orden":["s1","s2","s3","s4"]}'::jsonb),
  ('Bucles', 2, 'Relaciona cada herramienta de un bucle con su efecto.', 'Control de bucles', 'range genera una secuencia, continue salta a la siguiente vuelta y break termina el bucle.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"for"},{"id":"c2","texto":"range"},{"id":"c3","texto":"continue"},{"id":"c4","texto":"break"}],"destinos":[{"id":"d4","texto":"Sale del bucle"},{"id":"d1","texto":"Recorre los elementos de una secuencia"},{"id":"d3","texto":"Pasa a la siguiente iteración"},{"id":"d2","texto":"Crea una secuencia de números"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3","c4":"d4"}}'::jsonb),
  ('Excepciones', 1, 'Ordena el flujo para gestionar un error al convertir un valor.', 'Manejo de excepciones', 'La operación se intenta dentro de try y el bloque except gestiona el error del tipo indicado.', 'ordenar',
   '[{"id":"s3","texto":"Capturar el ValueError en except"},{"id":"s1","texto":"Entrar en el bloque try"},{"id":"s4","texto":"Mostrar una respuesta útil o continuar"},{"id":"s2","texto":"Intentar convertir el texto en un número"}]'::jsonb,
   '{"orden":["s1","s2","s3","s4"]}'::jsonb),
  ('Excepciones', 2, 'Relaciona cada término con su función al manejar errores.', 'Errores y excepciones', 'ValueError identifica un valor no válido; raise permite lanzar una excepción.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"try"},{"id":"c2","texto":"except"},{"id":"c3","texto":"ValueError"},{"id":"c4","texto":"raise"}],"destinos":[{"id":"d4","texto":"Lanza una excepción de forma explícita"},{"id":"d2","texto":"Gestiona una excepción ocurrida"},{"id":"d1","texto":"Contiene el código que se intenta ejecutar"},{"id":"d3","texto":"Indica que un valor no tiene el formato esperado"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3","c4":"d4"}}'::jsonb),
  ('Bibliotecas', 1, 'Ordena los pasos para utilizar una biblioteca externa en Python.', 'Uso de bibliotecas', 'Primero se instala un paquete si hace falta, después se importa y finalmente se usa en el programa.', 'ordenar',
   '[{"id":"s2","texto":"Importar el módulo que se necesita"},{"id":"s3","texto":"Llamar a una función de la biblioteca"},{"id":"s1","texto":"Instalar el paquete si no está disponible"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Bibliotecas', 2, 'Relaciona cada herramienta o formato con su uso.', 'Módulos y paquetes', 'pip instala paquetes; PyPI los distribuye; import los incorpora al código y JSON representa datos.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"pip"},{"id":"c2","texto":"PyPI"},{"id":"c3","texto":"import"},{"id":"c4","texto":"JSON"}],"destinos":[{"id":"d2","texto":"Índice público de paquetes de Python"},{"id":"d4","texto":"Formato para intercambiar datos estructurados"},{"id":"d1","texto":"Instala paquetes de Python"},{"id":"d3","texto":"Hace disponible un módulo en el archivo"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3","c4":"d4"}}'::jsonb),
  ('Pruebas unitarias', 1, 'Ordena los pasos para comprobar una función con una prueba.', 'Pruebas unitarias', 'La prueba ejecuta la función con datos conocidos, comprueba el resultado y muestra si la aserción falla.', 'ordenar',
   '[{"id":"s3","texto":"Ejecutar la prueba con pytest"},{"id":"s1","texto":"Preparar la función que se va a comprobar"},{"id":"s2","texto":"Escribir una aserción sobre el resultado esperado"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Pruebas unitarias', 2, 'Relaciona cada elemento de una prueba con su función.', 'Aserciones y pruebas', 'assert comprueba una condición, AssertionError indica que no se cumplió y pytest ejecuta las pruebas.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"assert"},{"id":"c2","texto":"AssertionError"},{"id":"c3","texto":"pytest"}],"destinos":[{"id":"d3","texto":"Descubre y ejecuta pruebas automatizadas"},{"id":"d1","texto":"Comprueba que una condición sea verdadera"},{"id":"d2","texto":"Señala que una aserción no se cumplió"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3"}}'::jsonb),
  ('Lectura y escritura de archivos', 1, 'Ordena el flujo para leer un archivo con un gestor de contexto.', 'Lectura de archivos', 'with abre el archivo como contexto, se leen los datos y el contexto lo cierra al terminar.', 'ordenar',
   '[{"id":"s3","texto":"Procesar el contenido leído"},{"id":"s1","texto":"Abrir el archivo con with open(...)"},{"id":"s4","texto":"Salir del bloque y cerrar el archivo"},{"id":"s2","texto":"Leer los datos del archivo"}]'::jsonb,
   '{"orden":["s1","s2","s3","s4"]}'::jsonb),
  ('Lectura y escritura de archivos', 2, 'Relaciona cada herramienta de archivos con su función.', 'Archivos y formatos', 'El modo r lee archivos, csv trabaja con tablas de datos y with gestiona su apertura y cierre.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"with open(...)"},{"id":"c2","texto":"modo r"},{"id":"c3","texto":"csv"}],"destinos":[{"id":"d2","texto":"Abre un archivo para lectura"},{"id":"d3","texto":"Lee y escribe datos separados por comas"},{"id":"d1","texto":"Administra el contexto y el cierre del archivo"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3"}}'::jsonb),
  ('Expresiones regulares', 1, 'Ordena los pasos para comprobar que un texto contiene solo dígitos.', 'Búsqueda con patrones', 'Se importa re, se define el patrón y se comprueba el texto completo con fullmatch.', 'ordenar',
   '[{"id":"s2","texto":"Definir un patrón que represente dígitos"},{"id":"s3","texto":"Comprobar el texto completo con fullmatch"},{"id":"s1","texto":"Importar el módulo re"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Expresiones regulares', 2, 'Relaciona cada función de re con lo que hace.', 'Funciones de re', 'fullmatch comprueba todo el texto, search busca una coincidencia y sub sustituye coincidencias.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"re.fullmatch"},{"id":"c2","texto":"re.search"},{"id":"c3","texto":"re.sub"}],"destinos":[{"id":"d2","texto":"Busca una coincidencia dentro del texto"},{"id":"d3","texto":"Sustituye las coincidencias encontradas"},{"id":"d1","texto":"Exige que coincida todo el texto"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3"}}'::jsonb),
  ('Programación orientada a objetos', 1, 'Ordena la creación y el uso de un objeto en Python.', 'Clases y objetos', 'La clase define el objeto; __init__ prepara su estado y después se crea una instancia.', 'ordenar',
   '[{"id":"s3","texto":"Crear una instancia de la clase"},{"id":"s1","texto":"Definir la clase"},{"id":"s2","texto":"Preparar sus atributos en __init__"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Programación orientada a objetos', 2, 'Relaciona cada elemento de una clase con su función.', 'Clases y métodos', 'class define una clase, __init__ prepara una instancia y self referencia el objeto actual.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"class"},{"id":"c2","texto":"__init__"},{"id":"c3","texto":"self"}],"destinos":[{"id":"d2","texto":"Inicializa el estado de una instancia"},{"id":"d3","texto":"Hace referencia al objeto actual"},{"id":"d1","texto":"Declara una clase"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3"}}'::jsonb),
  ('Conceptos adicionales', 1, 'Ordena los pasos de una comprensión que transforma una lista.', 'Comprensiones de listas', 'La expresión transforma cada elemento que produce el recorrido y construye una lista nueva.', 'ordenar',
   '[{"id":"s2","texto":"Aplicar la expresión a cada elemento"},{"id":"s3","texto":"Construir la nueva lista con los resultados"},{"id":"s1","texto":"Elegir la secuencia que se recorre"}]'::jsonb,
   '{"orden":["s1","s2","s3"]}'::jsonb),
  ('Conceptos adicionales', 2, 'Relaciona cada forma de recibir o producir valores con su resultado.', 'Argumentos y generadores', 'args recoge argumentos posicionales, kwargs recoge argumentos con nombre y yield produce valores de un generador.', 'asociar',
   '{"origenes":[{"id":"c1","texto":"*args"},{"id":"c2","texto":"**kwargs"},{"id":"c3","texto":"yield"}],"destinos":[{"id":"d3","texto":"Entrega un valor desde una función generadora"},{"id":"d1","texto":"Recoge argumentos posicionales adicionales"},{"id":"d2","texto":"Recoge argumentos adicionales con nombre"}]}'::jsonb,
   '{"asociaciones":{"c1":"d1","c2":"d2","c3":"d3"}}'::jsonb)
)
UPDATE academy.preguntas pregunta
SET enunciado = plantilla.enunciado,
    tipo_interaccion = CASE WHEN plantilla.modo = 'ordenar' THEN 'drag_drop' ELSE 'asociacion' END,
    configuracion = jsonb_build_object(
      'modo', plantilla.modo,
      'instruccion', CASE WHEN plantilla.modo = 'ordenar'
        THEN 'Arrastra los pasos para ordenarlos. En móvil también puedes usar las flechas.'
        ELSE 'Relaciona cada concepto con su función. Toca un concepto y después su pareja.' END
    ) || CASE WHEN plantilla.modo = 'ordenar'
      THEN jsonb_build_object('elementos', plantilla.elementos)
      ELSE plantilla.elementos
    END,
    respuesta_correcta = plantilla.respuesta,
    explicacion = plantilla.explicacion,
    concepto = plantilla.concepto
FROM academy.evaluacion_preguntas ep
JOIN academy.evaluaciones evaluacion ON evaluacion.id = ep.evaluacion_id AND evaluacion.tipo = 'intermedia'
JOIN academy.preguntas objetivo ON objetivo.id = ep.pregunta_id
JOIN academy.modulos modulo ON modulo.id = objetivo.modulo_id
JOIN academy.cursos curso ON curso.id = modulo.curso_id
  AND curso.titulo = 'Introducción a Python — CS50P (demo)'
JOIN plantillas plantilla ON plantilla.modulo = modulo.titulo AND plantilla.orden = ep.orden
WHERE pregunta.id = objetivo.id
  AND ep.origen <> 'original';

UPDATE academy.evaluaciones evaluacion
SET descripcion = 'Actividades de práctica no orales: ordenar pasos y relacionar conceptos de esta lección.'
WHERE evaluacion.tipo = 'intermedia'
  AND EXISTS (
    SELECT 1
    FROM academy.contenidos contenido
    JOIN academy.modulos modulo ON modulo.id = contenido.modulo_id
    JOIN academy.cursos curso ON curso.id = modulo.curso_id
    WHERE contenido.id = evaluacion.contenido_id
      AND curso.titulo = 'Introducción a Python — CS50P (demo)'
      AND EXISTS (
        SELECT 1
        FROM academy.evaluacion_preguntas ep
        WHERE ep.evaluacion_id = evaluacion.id
          AND ep.origen <> 'original'
      )
      AND modulo.titulo IN (
        'Funciones y variables', 'Condicionales', 'Bucles', 'Excepciones', 'Bibliotecas',
        'Pruebas unitarias', 'Lectura y escritura de archivos', 'Expresiones regulares',
        'Programación orientada a objetos', 'Conceptos adicionales'
      )
  );

DELETE FROM academy.opciones_pregunta opcion
USING academy.evaluacion_preguntas ep
JOIN academy.evaluaciones evaluacion ON evaluacion.id = ep.evaluacion_id
JOIN academy.preguntas pregunta ON pregunta.id = ep.pregunta_id
JOIN academy.modulos modulo ON modulo.id = pregunta.modulo_id
JOIN academy.cursos curso ON curso.id = modulo.curso_id
WHERE opcion.pregunta_id = ep.pregunta_id
  AND evaluacion.tipo = 'intermedia'
  AND ep.origen <> 'original'
  AND curso.titulo = 'Introducción a Python — CS50P (demo)'
  AND modulo.titulo IN (
    'Funciones y variables', 'Condicionales', 'Bucles', 'Excepciones', 'Bibliotecas',
    'Pruebas unitarias', 'Lectura y escritura de archivos', 'Expresiones regulares',
    'Programación orientada a objetos', 'Conceptos adicionales'
  )
  AND ep.orden IN (1, 2);

