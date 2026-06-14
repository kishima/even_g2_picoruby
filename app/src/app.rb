# Your PicoRuby program. Edit this file — it's the whole app.
# It is imported as a string by main.ts (Vite ?raw) and runs on the glasses.
#
# The bridge to the glasses is JS.global[:G2]:
#   g2.setText(str)            draw text (bottom area)
#   g2.onEvent { |type| ... }  "tap" / "up" / "down"  (double-tap exits, handled in JS)
#   g2.store(key, val)         persist a string (survives restart)
#   g2.read(key).await         read it back  (.await only inside a Task)
#   g2.canvas(w, h)            offscreen canvas; draw with the real Canvas 2D API
#   g2.show(canvas)            encode to PNG and show in the image area (top)
#
# Async calls (read/store/show) return JS promises — use `.await` inside a Task.
# The synchronous onEvent block must NOT use sleep/.await.

g2 = JS.global[:G2]
count = 0
secs  = 0

# Load the persisted counter. This top-level script runs as a Task, so .await is OK here.
begin
  v = g2.read("count").await.to_s
  count = v.empty? ? 0 : v.to_i
rescue => e
  # first run / not available
end

# Draw the counter into the top image area using the Canvas 2D API.
draw = lambda do
  cv = g2.canvas(288, 132)
  c  = cv.getContext("2d")
  c[:fillStyle] = "#555"           # light fill (black is invisible on the glasses)
  c.fillRect(0, 0, 288, 132)
  c[:strokeStyle] = "#fff"
  c[:lineWidth] = 6
  c.strokeRect(5, 5, 278, 122)     # border
  c[:fillStyle] = "#fff"
  c[:font] = "bold 56px sans-serif"
  c[:textAlign] = "center"
  c[:textBaseline] = "middle"
  c.fillText(count.to_s, 144, 66)  # the number
  g2.show(cv)
end

render = lambda do
  g2.setText("PicoRuby on Even G2\ntaps #{count}  (tap = +1, saved)\nuptime #{secs}s\ndouble-tap to exit")
end

# Tap to count (and persist). Swipe does nothing here — try adding your own.
g2.onEvent do |type|
  if type.to_s == "tap"
    count += 1
    g2.store("count", count.to_s)  # fire-and-forget is fine for a write
    render.call
    draw.call
  end
end

render.call
draw.call

# A background Task (driven by the pump) that ticks once a second. This is the
# "async" side: it sleeps, the scheduler wakes it, and it redraws.
Task.new do
  loop do
    sleep 1
    secs += 1
    render.call
  end
end
