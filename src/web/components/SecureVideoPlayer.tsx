import { useEffect, useRef, useState } from "react"
import type Hls from "hls.js"
import { Button } from "./ui/button"

export function VideoComingSoon({ status }: { status?: number }) {
  if (status !== 404) return null
  return <p role="status" className="rounded-panel border bg-muted p-4 text-muted-foreground">
    <strong>Vídeo em breve.</strong> Você já pode acompanhar a aula completa em texto.
  </p>
}

type Props = { src: string; title: string; poster?: string }

export function SecureVideoPlayer({ src, title, poster }: Props) {
  const ref = useRef<HTMLVideoElement>(null)
  const [attempt, retry] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failureStatus, setFailureStatus] = useState<number>()
  const missing = failureStatus === 404
  const [error, setError] = useState("")

  useEffect(() => {
    const video = ref.current!
    const controller = new AbortController()
    const { signal } = controller
    let hls: Hls | undefined
    setFailureStatus(undefined)
    setError("")
    setLoading(true)

    function fail(status?: number) {
      if (signal.aborted) return
      setLoading(false)
      setFailureStatus(status)
      if (status !== 404) setError(status === 401 ? "Para assistir, faça login novamente."
        : status === 403 ? "Este vídeo é conteúdo do plano Lite ou Pro."
        : "Não foi possível carregar o vídeo neste navegador.")
      hls?.destroy()
      hls = undefined
    }

    async function start() {
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        // Native media errors hide the HTTP status. Check the manifest on failure only.
        video.addEventListener("error", async () => {
          try {
            const response = await fetch(src, { credentials: "include", cache: "no-store", signal })
            fail(response.status)
          } catch { fail() }
        }, { signal })
        video.src = src
        return
      }
      const { default: Hls } = await import("hls.js")
      if (signal.aborted) return
      if (!Hls.isSupported()) return fail()
      hls = new Hls({ xhrSetup: xhr => { xhr.withCredentials = true } })
      hls.on(Hls.Events.ERROR, (_, data) => {
        const status = data.response?.code
        if (status === 404 && data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) fail(404)
        else if (data.fatal || status === 401 || status === 403) fail(status === 404 ? undefined : status)
      })
      hls.loadSource(src)
      hls.attachMedia(video)
    }
    start().catch(() => fail())
    return () => {
      controller.abort()
      hls?.destroy()
      video.removeAttribute("src")
      video.load()
    }
  }, [src, attempt])

  return <figure className="space-y-2">
    <VideoComingSoon status={failureStatus} />
    <video hidden={missing} ref={ref} controls playsInline preload="metadata" poster={poster} aria-label={title}
      className="aspect-video w-full rounded-panel bg-foreground"
      onLoadedMetadata={() => setLoading(false)} onWaiting={() => setLoading(true)}
      onCanPlay={() => setLoading(false)} />
    <figcaption hidden={missing} className="text-sm text-muted-foreground">{title}
      <span role="status">{loading && !error && " · Carregando vídeo…"}</span>
    </figcaption>
    {error && <div role="alert" className="rounded-control bg-danger-soft p-3 text-danger">
      {error} <Button variant="link" onClick={() => retry(n => n + 1)}>Tentar novamente</Button>
    </div>}
  </figure>
}
