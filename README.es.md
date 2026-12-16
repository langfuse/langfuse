> [!NOTE]
> **Nota sobre esta traducción:** este documento es una traducción al español del README original de Langfuse. Es posible que los enlaces incluidos en este documento (documentación, blog, integraciones, etc.) dirijan a páginas que están en inglés.

<img width="2400" height="600" alt="Langfuse by ClickHouse" src=".github/readme-banner.png" />

<div align="center">
   <div>
      <h3>
         <a href="https://cloud.langfuse.com">
            <strong>Langfuse Cloud</strong>
         </a> · 
         <a href="https://langfuse.com/self-hosting">
            <strong>Autoalojamiento</strong>
         </a> · 
         <a href="https://langfuse.com/docs/demo">
            <strong>Demo</strong>
         </a>
      </h3>
   </div>

   <div>
      <a href="https://langfuse.com/docs"><strong>Documentación</strong></a> ·
      <a href="https://github.com/langfuse/langfuse/issues"><strong>Reportar un error</strong></a> ·
      <a href="https://github.com/orgs/langfuse/discussions/categories/ideas"><strong>Solicitar una función</strong></a> ·
      <a href="https://langfuse.com/changelog"><strong>Registro de cambios</strong></a> ·
      <a href="https://langfuse.com/docs/roadmap"><strong>Hoja de ruta</strong></a>
   </div>
   <br/>
</div>

<p align="center">
   <a href="https://github.com/langfuse/langfuse/blob/main/LICENSE">
   <img src="https://img.shields.io/badge/License-MIT-E11311.svg" alt="Licencia MIT">
   </a>
   <a href="https://www.ycombinator.com/companies/langfuse"><img src="https://img.shields.io/badge/Y%20Combinator-W23-orange" alt="Y Combinator W23"></a>
   <a href="https://hub.docker.com/u/langfuse" target="_blank">
   <img alt="Descargas de Docker" src="https://img.shields.io/docker/pulls/langfuse/langfuse?labelColor=%20%23FDB062&logo=Docker&labelColor=%20%23528bff"></a>
   <a href="https://pypi.python.org/pypi/langfuse"><img src="https://img.shields.io/pypi/dm/langfuse?logo=python&logoColor=white&label=pypi%20langfuse&color=blue" alt="Paquete langfuse de Python en PyPi"></a>
   <a href="https://www.npmjs.com/package/@langfuse/core"><img src="https://img.shields.io/npm/dm/@langfuse/core?logo=npm&logoColor=white&label=npm%20%40langfuse%2Fcore&color=blue" alt="Paquete npm @langfuse/core"></a>
   <br/>
   <a href="https://discord.com/invite/7NXusRtqYU" target="_blank">
   <img src="https://img.shields.io/discord/1111061815649124414?logo=discord&labelColor=%20%235462eb&logoColor=%20%23f5f5f5&color=%20%235462eb"
      alt="Chatea en Discord"></a>
   <a href="https://twitter.com/intent/follow?screen_name=langfuse" target="_blank">
   <img src="https://img.shields.io/twitter/follow/langfuse?logo=X&color=%20%23f5f5f5"
      alt="Síguenos en X (Twitter)"></a>
   <a href="https://www.linkedin.com/company/langfuse/" target="_blank">
   <img src="https://custom-icon-badges.demolab.com/badge/LinkedIn-0A66C2?logo=linkedin-white&logoColor=fff"
      alt="Síguenos en LinkedIn"></a>
   <a href="https://github.com/langfuse/langfuse/graphs/commit-activity" target="_blank">
   <img alt="Commits del último mes" src="https://img.shields.io/github/commit-activity/m/langfuse/langfuse?labelColor=%20%2332b583&color=%20%2312b76a"></a>
   <a href="https://github.com/langfuse/langfuse/" target="_blank">
   <img alt="Issues cerrados" src="https://img.shields.io/github/issues-search?query=repo%3Alangfuse%2Flangfuse%20is%3Aclosed&label=issues%20closed&labelColor=%20%237d89b0&color=%20%235d6b98"></a>
   <a href="https://github.com/langfuse/langfuse/discussions/" target="_blank">
   <img alt="Publicaciones de discusión" src="https://img.shields.io/github/discussions/langfuse/langfuse?labelColor=%20%239b8afb&color=%20%237a5af8"></a>
</p>

<p align="center">
  <a href="./README.md"><img alt="README in English" src="https://img.shields.io/badge/English-d9d9d9"></a>
  <a href="./README.cn.md"><img alt="简体中文版自述文件" src="https://img.shields.io/badge/简体中文-d9d9d9"></a>
  <a href="./README.ja.md"><img alt="日本語のREADME" src="https://img.shields.io/badge/日本語-d9d9d9"></a>
  <a href="./README.kr.md"><img alt="README in Korean" src="https://img.shields.io/badge/한국어-d9d9d9"></a>
  <a href="./README.es.md"><img alt="README in Español" src="https://img.shields.io/badge/Espa%C3%B1ol-d9d9d9"></a>
</p>

Langfuse es una **plataforma de ingeniería de IA de código abierto** para **evaluaciones y observabilidad de agentes**. Es una plataforma abierta para cada llamada de IA que realiza tu empresa y cada agente que construyen tus equipos: permite seguir el uso y los costos, **trazar y evaluar** agentes, y usar datos de producción para lanzar mejor IA. Usa Langfuse Cloud o **autoalójalo en minutos**. Langfuse está **probado en entornos reales** a gran escala.

Mira una demostración rápida del proyecto aquí:

<a href="https://langfuse.com/watch-demo"><img width="37.5%" alt="Video general de Langfuse" src=".github/watch-demo.png"></a>

> ### 🧑‍💻 Estamos contratando
>
> ¿Te interesaría contribuir en Langfuse a tiempo completo? Langfuse está creciendo rápido (duplicamos el equipo en los últimos 6 meses). Desde enero de 2026 somos parte de ClickHouse. Contratamos de forma remota, con oficinas en Berlín, San Francisco, Ámsterdam y Nueva York.
> **[Ver puestos abiertos →](https://langfuse.com/careers?utm_source=github&utm_medium=readme&utm_campaign=hiring&utm_content=langfuse)**

## ✨ Funcionalidades principales

<img width="2400" alt="features" src="https://github.com/user-attachments/assets/0fad3dee-f3ad-423c-9f0d-7ccd0f26cc2d" />

- [Observabilidad de IA](https://langfuse.com/docs/observability/overview): Instrumenta tu aplicación y comienza a ingerir trazas en Langfuse, haciendo seguimiento de las llamadas a LLM y de otra lógica relevante de tu aplicación, como recuperación, embeddings o acciones de agentes. Inspecciona y depura registros complejos y sesiones de usuario. Construido sobre OpenTelemetry. Prueba la [demo](https://langfuse.com/docs/demo) interactiva para verlo en acción.

- [Topics](https://langfuse.com/docs/observability/features/topics) (beta) agrupa continuamente las trazas de producción en temas con nombre según Intención, Sentimiento, Resultado y Problemas, para que puedas ver cómo se usa tu agente y dónde falla sin leer cada traza. Explora mapas en vivo e instantáneas puntuales en la interfaz, o consulta los temas mediante la API, MCP y CLI. Lee [Introducing Topics](https://langfuse.com/blog/introducing-topics) para saber más.

- [Gestión de prompts](https://langfuse.com/docs/prompt-management/overview) te ayuda a gestionar de forma centralizada, versionar e iterar colaborativamente tus prompts. Gracias al sólido almacenamiento en caché del lado del servidor y del cliente, puedes iterar sobre los prompts sin añadir latencia a tu aplicación. El [LLM Playground](https://langfuse.com/docs/prompt-management/features/playground) te permite probar prompts y configuraciones de modelos; cuando ves un mal resultado en el trazado, puedes saltar directamente al playground para iterar sobre él.

- [Gestión de skills](https://langfuse.com/docs/skill-management/overview) (beta) incorpora versionado y etiquetas a las skills de agentes: un `SKILL.md` con instrucciones de la tarea más archivos de apoyo opcionales. Promueve o revierte versiones sin cambiar el código de la aplicación, y vincula versiones de skills con las trazas que produjeron.

- Las [Evaluaciones](https://langfuse.com/docs/evaluation/overview) son clave en el flujo de desarrollo de agentes de IA, y Langfuse se adapta a tus necesidades. Admite LLM como juez, evaluadores de código, recopilación de comentarios de usuarios, etiquetado manual y pipelines de evaluación personalizados mediante APIs/SDKs. Usa [Datasets y Experimentos](https://langfuse.com/docs/evaluation/experiments/datasets) para construir conjuntos de prueba y benchmarks para pruebas previas al despliegue y mejora continua.

- [AI Gateway](https://langfuse.com/docs/gateway/overview) (beta) le da a tu organización un único punto de acceso para las llamadas a tus proveedores de modelos. Mantén las credenciales de los proveedores en un solo lugar, entrega claves de gateway por usuario o cuenta de servicio, aprueba modelos de forma centralizada, haz seguimiento del gasto en IA por usuario, clave y modelo, y registra cada llamada como una traza de Langfuse.

- [Métricas y paneles](https://langfuse.com/docs/metrics/overview): Haz seguimiento de latencia, costo y calidad en cualquier dimensión con [paneles personalizados](https://langfuse.com/docs/metrics/features/custom-dashboards), la API de métricas y alertas.

- [API completa](https://langfuse.com/docs/api-and-data-platform/overview): Langfuse se usa con frecuencia para impulsar flujos de trabajo de ingeniería de IA a medida, aprovechando los bloques de construcción que ofrece mediante la API. Están disponibles una especificación OpenAPI, SDKs tipados para Python y JS/TS, la [CLI de Langfuse](https://langfuse.com/docs/api-and-data-platform/features/cli) y la [Langfuse Agent Skill](https://langfuse.com/docs/api-and-data-platform/features/agent-skill) para agentes de programación.

## 📦 Despliega Langfuse

<img width="2400" alt="deploy" src="https://github.com/user-attachments/assets/cf72e7f8-db7f-4e11-a2a1-ecfbe46f262c" />

### Langfuse Cloud

Despliegue gestionado por el equipo de Langfuse, con un generoso nivel gratuito y sin necesidad de tarjeta de crédito.

**[Regístrate en Langfuse Cloud →](https://langfuse.com/cloud)**

### Autoaloja Langfuse

Ejecuta Langfuse en tu propia infraestructura:

- [Docker Compose](https://langfuse.com/self-hosting/deployment/docker-compose): Ejecuta Langfuse en tu propia máquina o en una sola máquina virtual en 5 minutos. La guía también cubre cómo configurar la rotación de logs de Docker para que los logs de los contenedores no llenen el disco.

  ```bash
  # Obtén una copia del repositorio más reciente de Langfuse
  git clone --depth=1 https://github.com/langfuse/langfuse.git
  cd langfuse

  # Ejecuta el docker compose de langfuse
  docker compose up
  ```

- [Kubernetes (Helm)](https://langfuse.com/self-hosting/deployment/kubernetes-helm): Ejecuta Langfuse en un clúster de Kubernetes usando Helm. Este es el despliegue de producción preferido.
- Plantillas de Terraform: [AWS](https://langfuse.com/self-hosting/deployment/aws), [Azure](https://langfuse.com/self-hosting/deployment/azure), [GCP](https://langfuse.com/self-hosting/deployment/gcp)
- Mantenidos por la comunidad: [Render](https://langfuse.com/self-hosting/deployment/render), [Railway](https://langfuse.com/self-hosting/deployment/railway)

Consulta la [documentación de autoalojamiento](https://langfuse.com/self-hosting) para saber más sobre la arquitectura y las opciones de configuración.

> [!TIP]
> **¿Autoalojas Langfuse?** Suscríbete a la [lista de actualizaciones de autoalojamiento](https://langfuse.com/self-hosting#subscribe) para recibir un correo sobre funciones importantes y nuevas versiones de Langfuse de código abierto: solo actualizaciones de autoalojamiento, sin marketing.

## 🔌 Integraciones

<img width="2400" alt="integrations" src="https://github.com/user-attachments/assets/b85c9a45-68f0-4f76-b545-0e8632abef9f" />

Langfuse está construido sobre [OpenTelemetry](https://langfuse.com/integrations/native/opentelemetry), por lo que cualquier aplicación, framework o colector instrumentado con OpenTelemetry puede enviar trazas a Langfuse.

### Integraciones principales

| Integración | Compatible con | Descripción |
| --- | --- | --- |
| [OpenTelemetry](https://langfuse.com/integrations/native/opentelemetry) | Cualquier lenguaje | Envía trazas OTLP desde tu aplicación o desde el OpenTelemetry Collector al endpoint de OpenTelemetry de Langfuse. |
| [Langfuse AI Gateway](https://langfuse.com/docs/gateway/overview) (beta) | Cualquier cliente de OpenAI o Anthropic | Enruta las llamadas a modelos a través de un único endpoint para trazar cada llamada, mantener las claves de proveedores en un solo lugar y hacer seguimiento del costo sin cambios en el SDK ni en el código. |
| [SDK](https://langfuse.com/docs/observability/sdk/overview) | Python, JS/TS | Instrumentación manual usando los SDKs para máxima flexibilidad. |
| [OpenAI](https://langfuse.com/integrations/model-providers/openai-py) | Python, JS/TS | Instrumentación automática mediante un reemplazo directo del SDK de OpenAI. |
| [LangChain & LangGraph](https://langfuse.com/integrations/frameworks/langchain) | Python, JS/TS | Instrumentación automática pasando un callback handler a la aplicación de LangChain o LangGraph. |
| [LlamaIndex](https://langfuse.com/integrations/frameworks/llamaindex) | Python | Instrumentación automática mediante el sistema de callbacks de LlamaIndex. |
| [Haystack](https://langfuse.com/integrations/frameworks/haystack) | Python | Instrumentación automática mediante el sistema de trazado de contenido de Haystack. |
| [LiteLLM](https://langfuse.com/integrations/gateways/litellm) | Python, JS/TS (solo proxy) | Usa cualquier LLM como reemplazo directo de GPT. Usa Azure, OpenAI, Cohere, Anthropic, Ollama, VLLM, Sagemaker, HuggingFace, Replicate (más de 100 LLMs). |
| [Vercel AI SDK](https://langfuse.com/integrations/frameworks/vercel-ai-sdk) | JS/TS | Kit de herramientas de TypeScript diseñado para ayudar a los desarrolladores a crear aplicaciones con IA usando React, Next.js, Vue, Svelte, Node.js. |
| [Mastra](https://langfuse.com/integrations/frameworks/mastra) | JS/TS | Framework de código abierto para construir agentes de IA y sistemas multiagente. |
| [API](https://langfuse.com/docs/api-and-data-platform/features/public-api) | | Llama directamente a la API pública. Especificación OpenAPI disponible. |

### Paquetes integrados con Langfuse

| Nombre | Tipo | Descripción |
| --- | --- | --- |
| [OpenAI Agents SDK](https://langfuse.com/integrations/frameworks/openai-agents) | Framework de agentes | Framework ligero de OpenAI para construir flujos de trabajo multiagente. |
| [Claude Agent SDK](https://langfuse.com/integrations/frameworks/claude-agent-sdk) | Framework de agentes | Framework de código abierto de Anthropic para construir agentes que usan herramientas, con soporte nativo de MCP. |
| [Pydantic AI](https://langfuse.com/integrations/frameworks/pydantic-ai) | Framework de agentes | Framework de agentes en Python para construir aplicaciones de nivel producción con seguridad de tipos. |
| [Google ADK](https://langfuse.com/integrations/frameworks/google-adk) | Framework de agentes | Agent Development Kit de código abierto de Google para construir agentes. |
| [Strands Agents](https://langfuse.com/integrations/frameworks/strands-agents) | Framework de agentes | SDK de código abierto de AWS para construir y ejecutar agentes de IA. |
| [Spring AI](https://langfuse.com/integrations/frameworks/spring-ai) | Framework de agentes | Framework de Java para construir aplicaciones de IA en el ecosistema Spring. |
| [CrewAI](https://langfuse.com/integrations/frameworks/crewai) | Framework de agentes | Framework multiagente para la colaboración entre agentes y el uso de herramientas. |
| [AutoGen](https://langfuse.com/integrations/frameworks/autogen) | Framework de agentes | Plataforma LLM de código abierto para construir agentes distribuidos. |
| [smolagents](https://langfuse.com/integrations/frameworks/smolagents) | Framework de agentes | Framework de agentes de IA de código abierto. |
| [Instructor](https://langfuse.com/integrations/frameworks/instructor) | Biblioteca | Biblioteca para obtener salidas estructuradas de LLM (JSON, Pydantic). |
| [DSPy](https://langfuse.com/integrations/frameworks/dspy) | Biblioteca | Framework que optimiza sistemáticamente los prompts y pesos de los modelos de lenguaje. |
| [Mirascope](https://langfuse.com/integrations/frameworks/mirascope) | Biblioteca | Kit de herramientas de Python para construir aplicaciones con LLM. |
| [Ollama](https://langfuse.com/integrations/model-providers/ollama) | Modelo (local) | Ejecuta fácilmente LLMs de código abierto en tu propia máquina. |
| [Amazon Bedrock](https://langfuse.com/integrations/model-providers/amazon-bedrock) | Modelo | Ejecuta modelos fundacionales y modelos ajustados en AWS. |
| [Flowise](https://langfuse.com/integrations/no-code/flowise) | UI de chat/agentes | Constructor no-code en JS/TS para flujos de LLM personalizados. |
| [Langflow](https://langfuse.com/integrations/no-code/langflow) | UI de chat/agentes | UI basada en Python para LangChain, diseñada con react-flow para ofrecer una forma sencilla de experimentar y prototipar flujos. |
| [Dify](https://langfuse.com/integrations/no-code/dify) | UI de chat/agentes | Plataforma de código abierto para desarrollar aplicaciones con LLM, con constructor no-code. |
| [OpenWebUI](https://langfuse.com/integrations/no-code/openwebui) | UI de chat/agentes | Interfaz web de chat con LLM autoalojada que admite varios ejecutores de LLM, incluidos modelos autoalojados y locales. |
| [LobeChat](https://langfuse.com/integrations/no-code/lobechat) | UI de chat/agentes | Plataforma de chatbots de código abierto. |
| [Gradio](https://langfuse.com/integrations/other/gradio) | UI de chat/agentes | Biblioteca de Python de código abierto para construir interfaces web como una UI de chat. |
| [Promptfoo](https://langfuse.com/integrations/other/promptfoo) | Herramienta | Plataforma de pruebas de LLM de código abierto. |
| [Vapi](https://langfuse.com/integrations/no-code/vapi) | Plataforma | Plataforma de IA de voz de código abierto. |
| [Inferable](https://langfuse.com/integrations/frameworks/inferable) | Framework de agentes | Plataforma LLM de código abierto para construir agentes distribuidos. |
| [Goose](https://langfuse.com/integrations/no-code/goose) | Agente | Agente de IA de código abierto de Block que automatiza tareas de ingeniería. |

Consulta la [descripción general de integraciones](https://langfuse.com/integrations) para ver la lista completa de más de 100 integraciones.

## 🚀 Inicio rápido

Instrumenta tu aplicación y comienza a ingerir trazas en Langfuse, haciendo seguimiento de las llamadas a LLM y de otra lógica relevante de tu aplicación, como recuperación, embeddings o acciones de agentes. Inspecciona y depura registros complejos y sesiones de usuario.

### 🤖 Instalación con agentes (recomendada)

Instala la [Langfuse Agent Skill](https://github.com/langfuse/skills) para que tu agente de programación acceda a todas las funciones de Langfuse y luego pídele que añada trazado a tu aplicación:

```txt
Install the Langfuse Agent Skill from github.com/langfuse/skills
and use it to add tracing to this application with Langfuse
following best practices.
```

> (Traducción del prompt: «Instala la Langfuse Agent Skill desde github.com/langfuse/skills y úsala para añadir trazado a esta aplicación con Langfuse siguiendo las mejores prácticas». Se recomienda mantenerlo en inglés tal como aparece arriba.)

También puedes instalar la skill con la [CLI de skills](https://www.npmjs.com/package/skills) (`npx skills add langfuse/skills --skill "langfuse"`) o con el [plugin de Langfuse para Cursor](https://cursor.com/marketplace/langfuse). Si tu agente admite MCP, añade el [servidor MCP de documentación de Langfuse](https://langfuse.com/docs/docs-mcp) (`https://langfuse.com/api/mcp`, sin autenticación) para que pueda consultar la documentación actualizada mientras trabaja. Consulta la [guía de inicio](https://langfuse.com/docs/observability/get-started) para más detalles.

### 🛠️ Instalación manual

#### 1️⃣ Crea un nuevo proyecto

1.  [Crea una cuenta de Langfuse](https://langfuse.com/cloud) o [autoalójalo](https://langfuse.com/self-hosting)
2.  Crea un nuevo proyecto
3.  Crea nuevas credenciales de API en la configuración del proyecto

#### 2️⃣ Registra tu primera llamada a un LLM

El [decorador `@observe()`](https://langfuse.com/docs/observability/sdk/instrumentation#observe-wrapper) facilita trazar cualquier aplicación de LLM en Python. En este inicio rápido también usamos la [integración de OpenAI](https://langfuse.com/integrations/model-providers/openai-py) de Langfuse para capturar automáticamente todos los parámetros del modelo.

> [!TIP]
> ¿No usas OpenAI? Visita [nuestra documentación](https://langfuse.com/docs/observability/get-started) para aprender a registrar otros modelos y frameworks.

```bash
pip install langfuse openai
```

```bash filename=".env"
LANGFUSE_SECRET_KEY="sk-lf-..."
LANGFUSE_PUBLIC_KEY="pk-lf-..."
LANGFUSE_BASE_URL="https://cloud.langfuse.com" # 🇪🇺 Región UE
# LANGFUSE_BASE_URL="https://us.cloud.langfuse.com" # 🇺🇸 Región EE. UU.
# LANGFUSE_BASE_URL="https://jp.cloud.langfuse.com" # 🇯🇵 Región Japón
# LANGFUSE_BASE_URL="https://hipaa.cloud.langfuse.com" # ⚕️ Región HIPAA
```

```python /@observe()/ /from langfuse.openai import openai/ filename="main.py"
from langfuse import observe
from langfuse.openai import openai # Integración de OpenAI

@observe()
def story():
    return openai.chat.completions.create(
        model="gpt-4o",
        messages=[{"role": "user", "content": "What is Langfuse?"}],
    ).choices[0].message.content

@observe()
def main():
    return story()

main()
```

#### 3️⃣ Mira las trazas en Langfuse

Visualiza tus llamadas a modelos de lenguaje y otra lógica de tu aplicación en Langfuse.

<img width="1600" alt="example-trace-for-github" src="https://github.com/user-attachments/assets/8f6995b7-285f-441a-b52f-1331d13ceb45" />

_[Traza de ejemplo pública en Langfuse](https://cloud.langfuse.com/project/cloramnkj0002jz088vzn1ja4/traces/db22d0a442216b485abd83cc9df6d9ee)_

## 💭 Soporte

Cómo encontrar respuesta a tu pregunta:

- Nuestra [documentación](https://langfuse.com/docs) es el mejor lugar para empezar a buscar respuestas. Es completa y dedicamos mucho tiempo a mantenerla. También puedes sugerir ediciones a la documentación a través de GitHub.
- [Preguntas frecuentes de Langfuse](https://langfuse.com/faq), donde se responden las dudas más comunes.
- Usa «[Ask AI](https://langfuse.com/docs/ask-ai)» para obtener respuestas instantáneas a tus preguntas.

Canales de soporte:

- **Haz cualquier pregunta en nuestro [Q&A público](https://github.com/orgs/langfuse/discussions/categories/support) en GitHub Discussions.** Incluye tantos detalles como sea posible (por ejemplo, fragmentos de código, capturas de pantalla, información de contexto) para ayudarnos a entender tu pregunta.
- [Solicita una función](https://github.com/orgs/langfuse/discussions/categories/ideas) en GitHub Discussions.
- [Reporta un error](https://github.com/langfuse/langfuse/issues) en GitHub Issues.
- Para consultas urgentes, escríbenos mediante el widget de chat dentro de la aplicación.

## 🤝 Contribuir

¡Tus contribuciones son bienvenidas!

- Vota por [Ideas](https://github.com/orgs/langfuse/discussions/categories/ideas) en GitHub Discussions.
- Crea y comenta [Issues](https://github.com/langfuse/langfuse/issues).
- Abre un PR: consulta [CONTRIBUTING.md](CONTRIBUTING.md) para ver cómo configurar un entorno de desarrollo.

## 🥇 Licencia

Este repositorio tiene licencia MIT, excepto las carpetas `ee`. Consulta [LICENSE](LICENSE) y la [documentación](https://langfuse.com/handbook/chapters/open-source) para más detalles.

## Dependencias

Desplegamos esta base de código en contenedores Docker. Consulta [web/Dockerfile](web/Dockerfile) y [worker/Dockerfile](worker/Dockerfile) para ver cómo se construyen las imágenes, incluidas las imágenes base que utilizan.

## ⭐️ Historial de estrellas

<a href="https://star-history.com/#langfuse/langfuse&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=langfuse/langfuse&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=langfuse/langfuse&type=Date" />
   <img alt="Gráfico del historial de estrellas" src="https://api.star-history.com/svg?repos=langfuse/langfuse&type=Date" style="border-radius: 15px;" />
 </picture>
</a>

## ❤️ Proyectos de código abierto que usan Langfuse

Principales proyectos de código abierto que usan el SDK de Langfuse para Python o JS/TS, ordenados por estrellas ([Fuente](https://github.com/langfuse/langfuse-docs/blob/main/components-mdx/dependents)):

| Repositorio | Estrellas |
| :--- | ---: |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/130738209?s=40&v=4" width="20" height="20" alt=""> &nbsp; [Significant-Gravitas](https://github.com/Significant-Gravitas) / [AutoGPT](https://github.com/Significant-Gravitas/AutoGPT) | 187903 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/127165244?s=40&v=4" width="20" height="20" alt=""> &nbsp; [langgenius](https://github.com/langgenius) / [dify](https://github.com/langgenius/dify) | 160407 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/85702467?s=40&v=4" width="20" height="20" alt=""> &nbsp; [langflow-ai](https://github.com/langflow-ai) / [langflow](https://github.com/langflow-ai/langflow) | 156333 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/4158466?s=40&v=4" width="20" height="20" alt=""> &nbsp; [bytedance](https://github.com/bytedance) / [deer-flow](https://github.com/bytedance/deer-flow) | 84985 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/320819803?s=40&v=4" width="20" height="20" alt=""> &nbsp; [cheaper-inference](https://github.com/cheaper-inference) / [OmniRoute](https://github.com/cheaper-inference/OmniRoute) | 84532 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/131470832?s=40&v=4" width="20" height="20" alt=""> &nbsp; [lobehub](https://github.com/lobehub) / [lobehub](https://github.com/lobehub/lobehub) | 83873 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/23818?s=40&v=4" width="20" height="20" alt=""> &nbsp; [abi](https://github.com/abi) / [screenshot-to-code](https://github.com/abi/screenshot-to-code) | 81022 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/6154722?s=40&v=4" width="20" height="20" alt=""> &nbsp; [microsoft](https://github.com/microsoft) / [ai-agents-for-beginners](https://github.com/microsoft/ai-agents-for-beginners) | 78925 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/14957082?s=40&v=4" width="20" height="20" alt=""> &nbsp; [openai](https://github.com/openai) / [openai-cookbook](https://github.com/openai/openai-cookbook) | 76955 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/184127137?s=40&v=4" width="20" height="20" alt=""> &nbsp; [cline](https://github.com/cline) / [cline](https://github.com/cline/cline) | 71312 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/121462774?s=40&v=4" width="20" height="20" alt=""> &nbsp; [BerriAI](https://github.com/BerriAI) / [litellm](https://github.com/BerriAI/litellm) | 62709 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/130722866?s=40&v=4" width="20" height="20" alt=""> &nbsp; [run-llama](https://github.com/run-llama) / [llama_index](https://github.com/run-llama/llama_index) | 52806 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/169401942?s=40&v=4" width="20" height="20" alt=""> &nbsp; [LibreChat-AI](https://github.com/LibreChat-AI) / [LibreChat](https://github.com/LibreChat-AI/LibreChat) | 46745 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/67365215?s=40&v=4" width="20" height="20" alt=""> &nbsp; [volcengine](https://github.com/volcengine) / [OpenViking](https://github.com/volcengine/OpenViking) | 41535 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/118165258?s=40&v=4" width="20" height="20" alt=""> &nbsp; [HKUDS](https://github.com/HKUDS) / [LightRAG](https://github.com/HKUDS/LightRAG) | 40529 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/15967950?s=40&v=4" width="20" height="20" alt=""> &nbsp; [directus](https://github.com/directus) / [directus](https://github.com/directus/directus) | 38820 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/34411969?s=40&v=4" width="20" height="20" alt=""> &nbsp; [DayuanJiang](https://github.com/DayuanJiang) / [next-ai-draw-io](https://github.com/DayuanJiang/next-ai-draw-io) | 36683 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/131946000?s=40&v=4" width="20" height="20" alt=""> &nbsp; [onyx-dot-app](https://github.com/onyx-dot-app) / [onyx](https://github.com/onyx-dot-app/onyx) | 33212 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/102226726?s=40&v=4" width="20" height="20" alt=""> &nbsp; [labring](https://github.com/labring) / [FastGPT](https://github.com/labring/FastGPT) | 29994 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/149120496?s=40&v=4" width="20" height="20" alt=""> &nbsp; [mastra-ai](https://github.com/mastra-ai) / [mastra](https://github.com/mastra-ai/mastra) | 29335 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/14985020?s=40&v=4" width="20" height="20" alt=""> &nbsp; [vercel](https://github.com/vercel) / [ai](https://github.com/vercel/ai) | 27740 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/157326433?s=40&v=4" width="20" height="20" alt=""> &nbsp; [onlook-dev](https://github.com/onlook-dev) / [onlook](https://github.com/onlook-dev/onlook) | 27117 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/137907881?s=40&v=4" width="20" height="20" alt=""> &nbsp; [promptfoo](https://github.com/promptfoo) / [promptfoo](https://github.com/promptfoo/promptfoo) | 26836 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/170767358?s=40&v=4" width="20" height="20" alt=""> &nbsp; [kortix-ai](https://github.com/kortix-ai) / [CompanyOS](https://github.com/kortix-ai/CompanyOS) | 20378 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/255961667?s=40&v=4" width="20" height="20" alt=""> &nbsp; [gastownhall](https://github.com/gastownhall) / [gastown](https://github.com/gastownhall/gastown) | 18691 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/134388954?s=40&v=4" width="20" height="20" alt=""> &nbsp; [camel-ai](https://github.com/camel-ai) / [camel](https://github.com/camel-ai/camel) | 18010 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/185937207?s=40&v=4" width="20" height="20" alt=""> &nbsp; [suitenumerique](https://github.com/suitenumerique) / [docs](https://github.com/suitenumerique/docs) | 16967 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/109217591?s=40&v=4" width="20" height="20" alt=""> &nbsp; [Arindam200](https://github.com/Arindam200) / [awesome-ai-apps](https://github.com/Arindam200/awesome-ai-apps) | 16712 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/24586296?s=40&v=4" width="20" height="20" alt=""> &nbsp; [apify](https://github.com/apify) / [apify-mcp-server](https://github.com/apify/apify-mcp-server) | 14774 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/264152072?s=40&v=4" width="20" height="20" alt=""> &nbsp; [The-PR-Agent](https://github.com/The-PR-Agent) / [pr-agent](https://github.com/The-PR-Agent/pr-agent) | 14686 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/6154722?s=40&v=4" width="20" height="20" alt=""> &nbsp; [microsoft](https://github.com/microsoft) / [agent-framework](https://github.com/microsoft/agent-framework) | 14532 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/193350244?s=40&v=4" width="20" height="20" alt=""> &nbsp; [The-Pocket](https://github.com/The-Pocket) / [PocketFlow](https://github.com/The-Pocket/PocketFlow) | 11303 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/14957082?s=40&v=4" width="20" height="20" alt=""> &nbsp; [openai](https://github.com/openai) / [codex-security](https://github.com/openai/codex-security) | 11301 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/187570293?s=40&v=4" width="20" height="20" alt=""> &nbsp; [tambo-ai](https://github.com/tambo-ai) / [tambo](https://github.com/tambo-ai/tambo) | 11222 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/201282378?s=40&v=4" width="20" height="20" alt=""> &nbsp; [VoltAgent](https://github.com/VoltAgent) / [voltagent](https://github.com/VoltAgent/voltagent) | 10920 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/207005519?s=40&v=4" width="20" height="20" alt=""> &nbsp; [mcp-use](https://github.com/mcp-use) / [mcp-use](https://github.com/mcp-use/mcp-use) | 10846 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/17074854?s=40&v=4" width="20" height="20" alt=""> &nbsp; [yugabyte](https://github.com/yugabyte) / [yugabyte-db](https://github.com/yugabyte/yugabyte-db) | 10649 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/207381488?s=40&v=4" width="20" height="20" alt=""> &nbsp; [droidrun](https://github.com/droidrun) / [mobilerun](https://github.com/droidrun/mobilerun) | 9947 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/454862?s=40&v=4" width="20" height="20" alt=""> &nbsp; [MervinPraison](https://github.com/MervinPraison) / [PraisonAI](https://github.com/MervinPraison/PraisonAI) | 9321 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/3412179?s=40&v=4" width="20" height="20" alt=""> &nbsp; [miurla](https://github.com/miurla) / [morphic](https://github.com/miurla/morphic) | 9275 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/123981229?s=40&v=4" width="20" height="20" alt=""> &nbsp; [plastic-labs](https://github.com/plastic-labs) / [honcho](https://github.com/plastic-labs/honcho) | 7944 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/58117316?s=40&v=4" width="20" height="20" alt=""> &nbsp; [raycast](https://github.com/raycast) / [extensions](https://github.com/raycast/extensions) | 7832 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/215317808?s=40&v=4" width="20" height="20" alt=""> &nbsp; [2FastLabs](https://github.com/2FastLabs) / [agent-squad](https://github.com/2FastLabs/agent-squad) | 7799 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/35524243?s=40&v=4" width="20" height="20" alt=""> &nbsp; [xerrors](https://github.com/xerrors) / [Yuxi](https://github.com/xerrors/Yuxi) | 7601 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/132635806?s=40&v=4" width="20" height="20" alt=""> &nbsp; [refly-ai](https://github.com/refly-ai) / [refly](https://github.com/refly-ai/refly) | 7547 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/156485526?s=40&v=4" width="20" height="20" alt=""> &nbsp; [crestalnetwork](https://github.com/crestalnetwork) / [intentkit](https://github.com/crestalnetwork/intentkit) | 6524 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/47287758?s=40&v=4" width="20" height="20" alt=""> &nbsp; [coleam00](https://github.com/coleam00) / [ottomator-agents](https://github.com/coleam00/ottomator-agents) | 5791 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/88676955?s=40&v=4" width="20" height="20" alt=""> &nbsp; [zenml-io](https://github.com/zenml-io) / [zenml](https://github.com/zenml-io/zenml) | 5635 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/185852128?s=40&v=4" width="20" height="20" alt=""> &nbsp; [colanode](https://github.com/colanode) / [colanode](https://github.com/colanode/colanode) | 5186 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/132832125?s=40&v=4" width="20" height="20" alt=""> &nbsp; [getzep](https://github.com/getzep) / [zep](https://github.com/getzep/zep) | 4989 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/85702467?s=40&v=4" width="20" height="20" alt=""> &nbsp; [langflow-ai](https://github.com/langflow-ai) / [openrag](https://github.com/langflow-ai/openrag) | 4671 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/8251002?s=40&v=4" width="20" height="20" alt=""> &nbsp; [JoshuaC215](https://github.com/JoshuaC215) / [agent-service-toolkit](https://github.com/JoshuaC215/agent-service-toolkit) | 4564 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/308338691?s=40&v=4" width="20" height="20" alt=""> &nbsp; [FlowElement-xinliuyuansu](https://github.com/FlowElement-xinliuyuansu) / [m_flow](https://github.com/FlowElement-xinliuyuansu/m_flow) | 4509 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/98460328?s=40&v=4" width="20" height="20" alt=""> &nbsp; [panaversity](https://github.com/panaversity) / [learn-agentic-ai](https://github.com/panaversity/learn-agentic-ai) | 4395 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/188657705?s=40&v=4" width="20" height="20" alt=""> &nbsp; [bragai](https://github.com/bragai) / [bRAG-langchain](https://github.com/bragai/bRAG-langchain) | 4196 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/248286111?s=40&v=4" width="20" height="20" alt=""> &nbsp; [strukto-ai](https://github.com/strukto-ai) / [mirage](https://github.com/strukto-ai/mirage) | 3763 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/3299148?s=40&v=4" width="20" height="20" alt=""> &nbsp; [awslabs](https://github.com/awslabs) / [agentcore-samples](https://github.com/awslabs/agentcore-samples) | 3512 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/44717411?s=40&v=4" width="20" height="20" alt=""> &nbsp; [ding113](https://github.com/ding113) / [claude-code-hub](https://github.com/ding113/claude-code-hub) | 3399 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/153429891?s=40&v=4" width="20" height="20" alt=""> &nbsp; [rpamis](https://github.com/rpamis) / [comet](https://github.com/rpamis/comet) | 3270 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/153761188?s=40&v=4" width="20" height="20" alt=""> &nbsp; [remix-project-org](https://github.com/remix-project-org) / [remix-project](https://github.com/remix-project-org/remix-project) | 3096 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/34125411?s=40&v=4" width="20" height="20" alt=""> &nbsp; [tsedio](https://github.com/tsedio) / [tsed](https://github.com/tsedio/tsed) | 3091 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/11744586?s=40&v=4" width="20" height="20" alt=""> &nbsp; [MetaMask](https://github.com/MetaMask) / [metamask-mobile](https://github.com/MetaMask/metamask-mobile) | 3080 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/11855343?s=40&v=4" width="20" height="20" alt=""> &nbsp; [pingcap](https://github.com/pingcap) / [autoflow](https://github.com/pingcap/autoflow) | 2979 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/62564480?s=40&v=4" width="20" height="20" alt=""> &nbsp; [wassim249](https://github.com/wassim249) / [fastapi-langgraph-agent-production-ready-template](https://github.com/wassim249/fastapi-langgraph-agent-production-ready-template) | 2726 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/204899035?s=40&v=4" width="20" height="20" alt=""> &nbsp; [Agent-Field](https://github.com/Agent-Field) / [agentfield](https://github.com/Agent-Field/agentfield) | 2644 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/185937207?s=40&v=4" width="20" height="20" alt=""> &nbsp; [suitenumerique](https://github.com/suitenumerique) / [meet](https://github.com/suitenumerique/meet) | 2468 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/179994263?s=40&v=4" width="20" height="20" alt=""> &nbsp; [YFGaia](https://github.com/YFGaia) / [dify-plus](https://github.com/YFGaia/dify-plus) | 2263 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/148051844?s=40&v=4" width="20" height="20" alt=""> &nbsp; [PrimeIntellect-ai](https://github.com/PrimeIntellect-ai) / [prime-rl](https://github.com/PrimeIntellect-ai/prime-rl) | 2215 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/46323662?s=40&v=4" width="20" height="20" alt=""> &nbsp; [TheSpaghettiDetective](https://github.com/TheSpaghettiDetective) / [obico-server](https://github.com/TheSpaghettiDetective/obico-server) | 1924 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/186889946?s=40&v=4" width="20" height="20" alt=""> &nbsp; [ai-hero-dev](https://github.com/ai-hero-dev) / [ai-hero](https://github.com/ai-hero-dev/ai-hero) | 1915 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/1548229?s=40&v=4" width="20" height="20" alt=""> &nbsp; [arabold](https://github.com/arabold) / [docs-mcp-server](https://github.com/arabold/docs-mcp-server) | 1856 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/2314423?s=40&v=4" width="20" height="20" alt=""> &nbsp; [trailofbits](https://github.com/trailofbits) / [buttercup](https://github.com/trailofbits/buttercup) | 1741 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/85268109?s=40&v=4" width="20" height="20" alt=""> &nbsp; [MLSysOps](https://github.com/MLSysOps) / [MLE-agent](https://github.com/MLSysOps/MLE-agent) | 1580 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/30079057?s=40&v=4" width="20" height="20" alt=""> &nbsp; [kodustech](https://github.com/kodustech) / [kodus-ai](https://github.com/kodustech/kodus-ai) | 1565 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/95047587?s=40&v=4" width="20" height="20" alt=""> &nbsp; [bugbasesecurity](https://github.com/bugbasesecurity) / [pentest-copilot](https://github.com/bugbasesecurity/pentest-copilot) | 1546 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/297117619?s=40&v=4" width="20" height="20" alt=""> &nbsp; [agentconnect-md](https://github.com/agentconnect-md) / [agentconnect](https://github.com/agentconnect-md/agentconnect) | 1514 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/144196744?s=40&v=4" width="20" height="20" alt=""> &nbsp; [TIGER-AI-Lab](https://github.com/TIGER-AI-Lab) / [TheoremExplainAgent](https://github.com/TIGER-AI-Lab/TheoremExplainAgent) | 1513 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/160371962?s=40&v=4" width="20" height="20" alt=""> &nbsp; [hashgraph-online](https://github.com/hashgraph-online) / [awesome-codex-plugins](https://github.com/hashgraph-online/awesome-codex-plugins) | 1508 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/22758471?s=40&v=4" width="20" height="20" alt=""> &nbsp; [Gsync](https://github.com/Gsync) / [jobsync](https://github.com/Gsync/jobsync) | 1493 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/123133689?s=40&v=4" width="20" height="20" alt=""> &nbsp; [inkeep](https://github.com/inkeep) / [agents](https://github.com/inkeep/agents) | 1490 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/65890619?s=40&v=4" width="20" height="20" alt=""> &nbsp; [zstar1003](https://github.com/zstar1003) / [ragflow-plus](https://github.com/zstar1003/ragflow-plus) | 1465 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/2045570?s=40&v=4" width="20" height="20" alt=""> &nbsp; [hotovo](https://github.com/hotovo) / [aider-desk](https://github.com/hotovo/aider-desk) | 1463 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/184127137?s=40&v=4" width="20" height="20" alt=""> &nbsp; [cline](https://github.com/cline) / [kanban](https://github.com/cline/kanban) | 1376 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/248630197?s=40&v=4" width="20" height="20" alt=""> &nbsp; [wanxingai](https://github.com/wanxingai) / [LightAgent](https://github.com/wanxingai/LightAgent) | 1245 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/16997807?s=40&v=4" width="20" height="20" alt=""> &nbsp; [FranciscoMoretti](https://github.com/FranciscoMoretti) / [chat-js](https://github.com/FranciscoMoretti/chat-js) | 1203 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/45643866?s=40&v=4" width="20" height="20" alt=""> &nbsp; [cognizant-ai-lab](https://github.com/cognizant-ai-lab) / [neuro-san-studio](https://github.com/cognizant-ai-lab/neuro-san-studio) | 1194 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/242540347?s=40&v=4" width="20" height="20" alt=""> &nbsp; [okou-ai](https://github.com/okou-ai) / [okou](https://github.com/okou-ai/okou) | 1162 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/18422723?s=40&v=4" width="20" height="20" alt=""> &nbsp; [alishobeiri](https://github.com/alishobeiri) / [thread-notebook](https://github.com/alishobeiri/thread-notebook) | 1106 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/121352441?s=40&v=4" width="20" height="20" alt=""> &nbsp; [openops-cloud](https://github.com/openops-cloud) / [openops](https://github.com/openops-cloud/openops) | 1081 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/151867818?s=40&v=4" width="20" height="20" alt=""> &nbsp; [dynamiq-ai](https://github.com/dynamiq-ai) / [dynamiq](https://github.com/dynamiq-ai/dynamiq) | 1073 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/176438967?s=40&v=4" width="20" height="20" alt=""> &nbsp; [trendy-design](https://github.com/trendy-design) / [llmchat](https://github.com/trendy-design/llmchat) | 1072 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/230847519?s=40&v=4" width="20" height="20" alt=""> &nbsp; [cuga-project](https://github.com/cuga-project) / [cuga-agent](https://github.com/cuga-project/cuga-agent) | 1070 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/315596236?s=40&v=4" width="20" height="20" alt=""> &nbsp; [Minima-AI-Inc](https://github.com/Minima-AI-Inc) / [minima](https://github.com/Minima-AI-Inc/minima) | 1056 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/209605279?s=40&v=4" width="20" height="20" alt=""> &nbsp; [ZTE-AICloud](https://github.com/ZTE-AICloud) / [Co-Sight](https://github.com/ZTE-AICloud/Co-Sight) | 1015 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/174703732?s=40&v=4" width="20" height="20" alt=""> &nbsp; [china-qijizhifeng](https://github.com/china-qijizhifeng) / [agentic-harness-engineering](https://github.com/china-qijizhifeng/agentic-harness-engineering) | 959 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/17177659?s=40&v=4" width="20" height="20" alt=""> &nbsp; [sanity-io](https://github.com/sanity-io) / [next-sanity](https://github.com/sanity-io/next-sanity) | 956 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/123981229?s=40&v=4" width="20" height="20" alt=""> &nbsp; [plastic-labs](https://github.com/plastic-labs) / [tutor-gpt](https://github.com/plastic-labs/tutor-gpt) | 933 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/209155962?s=40&v=4" width="20" height="20" alt=""> &nbsp; [strands-agents](https://github.com/strands-agents) / [samples](https://github.com/strands-agents/samples) | 924 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/20493493?s=40&v=4" width="20" height="20" alt=""> &nbsp; [andysingal](https://github.com/andysingal) / [llm-course](https://github.com/andysingal/llm-course) | 891 |
| <img class="avatar mr-2" src="https://avatars.githubusercontent.com/u/7464134?s=40&v=4" width="20" height="20" alt=""> &nbsp; [groq](https://github.com/groq) / [openbench](https://github.com/groq/openbench) | 832 |

## 🔒 Seguridad y privacidad

Nos tomamos en serio la seguridad y la privacidad de los datos. Consulta nuestra página de [Seguridad y Privacidad](https://langfuse.com/security) para más información.

### Telemetría

De forma predeterminada, Langfuse reporta automáticamente estadísticas básicas de uso de las instancias autoalojadas a un servidor centralizado (PostHog).

Esto nos ayuda a:

1. Entender cómo se usa Langfuse y mejorar las funciones más relevantes.
2. Hacer seguimiento del uso general para reportes internos y externos (por ejemplo, de recaudación de fondos).

La telemetría no incluye trazas en bruto, prompts, observaciones, puntuaciones ni contenido de datasets. Documentamos los campos exactos que se recopilan, a dónde se envían y la referencia de implementación en nuestra [documentación de telemetría](https://langfuse.com/self-hosting/security/telemetry).

Enviar o no estas estadísticas es decisión del propietario del despliegue. Para Langfuse OSS, puedes desactivarlo configurando `TELEMETRY_ENABLED=false`.

<!-- Scarf pixel — analítica sin cookies y respetuosa con la privacidad para las vistas del README (sin cookies, sin almacenar IP/PII). https://docs.scarf.sh/web-traffic/ -->
<img referrerpolicy="no-referrer-when-downgrade" src="https://static.scarf.sh/a.png?x-pxid=5f9b700f-ee94-4940-b005-e72def008ffa&page=README.md" />