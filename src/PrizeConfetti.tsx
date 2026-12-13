import { useEffect, useRef } from 'react'

// Team Quiz prize reveal, adapted from its GameRoom.jsx.
const colors = ['#facc15', '#22c55e', '#38bdf8', '#fb7185', '#a78bfa', '#f97316', '#f8fafc']

export function PrizeConfetti({ onFinish }: { onFinish: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onFinish()
      return
    }

    let frameId = 0
    const pixelRatio = window.devicePixelRatio || 1
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * pixelRatio)
      canvas.height = Math.floor(window.innerHeight * pixelRatio)
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const particles = Array.from({ length: 150 }, () => {
      const angle = (-115 + Math.random() * 50) * (Math.PI / 180)
      const speed = 9 + Math.random() * 13
      const drift = (Math.random() - 0.5) * 3.5
      return {
        x: window.innerWidth / 2,
        y: window.innerHeight + 8,
        vx: Math.cos(angle) * speed + drift,
        vy: Math.sin(angle) * speed,
        width: 5 + Math.random() * 8,
        height: 8 + Math.random() * 14,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * Math.PI,
        rotationSpeed: (Math.random() - 0.5) * 0.36,
        gravity: 0.24 + Math.random() * 0.12,
        drag: 0.988 + Math.random() * 0.006,
      }
    })

    const startedAt = performance.now()
    const draw = (timestamp: number) => {
      const elapsed = timestamp - startedAt
      context.clearRect(0, 0, window.innerWidth, window.innerHeight)
      if (elapsed >= 3000) {
        onFinish()
        return
      }
      const opacity = Math.max(0, 1 - Math.max(0, elapsed - 1800) / 1000)
      for (const particle of particles) {
        particle.vx *= particle.drag
        particle.vy = particle.vy * particle.drag + particle.gravity
        particle.x += particle.vx
        particle.y += particle.vy
        particle.rotation += particle.rotationSpeed
        context.save()
        context.globalAlpha = opacity
        context.translate(particle.x, particle.y)
        context.rotate(particle.rotation)
        context.fillStyle = particle.color
        context.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height)
        context.restore()
      }
      frameId = window.requestAnimationFrame(draw)
    }
    frameId = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', resize)
    }
  }, [onFinish])

  return <canvas ref={canvasRef} className="prize-confetti" aria-hidden="true"/>
}
