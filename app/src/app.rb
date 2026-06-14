# Your PicoRuby program — a guided tour of every bridge feature (window.G2).
# Edit this file; it is the whole app. main.ts imports it as a string (Vite ?raw).
#
# Controls: swipe up/down = change page, tap = the page's action, double-tap = exit.
# The sync callback (onEvent) handles tap/swipe in place (no pump needed). Async
# work (fetch / sleep / store / .await) runs inside a Task (driven by the pump).

g2 = JS.global[:G2]

PAGES = 11
page  = 0
img_req = nil      # "on"/"off": switch image mode in the task (rebuild is async)
loc = "?"          # GPS text
taps  = 0
last  = "-"
secs  = 0
net   = "(tap to fetch)"
net_busy = false
net_req  = false
info  = "(loading...)"
launch = "?"
ix = iy = iz = 0.0
batt = "?"         # battery % (the only reliable DeviceStatus field on this build)
mic_on = false
aud_frames = 0
aud_bytes  = 0
loaded_raw = "?"
save_req   = false
save_state = "-"

# --- startup (this top-level script runs as a Task, so .await is OK here) ---
launch = g2.launchSource.to_s
begin
  loaded_raw = g2.read("ruby_taps").await.to_s     # SDK localStorage (persist)
  taps = loaded_raw.empty? ? 0 : loaded_raw.to_i
rescue => e
  loaded_raw = "load err: #{e}"
end
begin
  d = g2.device.await
  u = g2.user.await
  dm = d ? d[:model].to_s : "?"
  un = u ? u[:name].to_s : "?"
  uc = u ? u[:country].to_s : "?"
  info = "device: #{dm}\nuser: #{un} (#{uc})"
  st = d ? d[:status] : nil
  batt = st ? st[:batteryLevel].to_s : "?"
rescue => e
  info = "info err: #{e}"
end

pad = lambda { |n| n < 10 ? "0#{n}" : n.to_s }
time_str = lambda do
  dt = JS.global[:Date].new
  "#{pad.call(dt.getHours().to_i)}:#{pad.call(dt.getMinutes().to_i)}:#{pad.call(dt.getSeconds().to_i)}"
end

# Draw an image FROM Ruby using the real Canvas 2D API, then show it on the glasses.
# g2.canvas(w,h) makes an offscreen canvas; we draw with fillRect/strokeRect/line/
# fillText via JS interop; g2.show(canvas) encodes it to PNG and sends it.
draw_demo = lambda do
  cv = g2.canvas(288, 120)
  c  = cv.getContext("2d")
  c[:fillStyle] = "#555"           # light fill so it's visible on the glasses
  c.fillRect(0, 0, 288, 120)
  c[:strokeStyle] = "#fff"
  c[:lineWidth] = 5
  c.strokeRect(4, 4, 280, 112)     # border
  c.beginPath; c.moveTo(8, 8);   c.lineTo(280, 112); c.stroke   # diagonal lines
  c.beginPath; c.moveTo(280, 8); c.lineTo(8, 112);   c.stroke
  c[:fillStyle] = "#fff"
  c[:font] = "bold 34px sans-serif"
  c[:textAlign] = "center"
  c[:textBaseline] = "middle"
  c.fillText("Ruby draw", 144, 60)
  g2.show(cv)
end

render = lambda do
  body =
    case page
    when 0
      "Welcome (launch: #{launch})\nSwipe = page\nTap = action\nDouble-tap = exit"
    when 1
      "Time (JS.Date)\nnow #{time_str.call}\nelapsed #{secs}s (1/s = pump)"
    when 2
      "Device / User (SDK)\n#{info}"
    when 3
      sum = (1..100).reduce(0) { |a, b| a + b }
      "Ruby / Math\nsum 1..100 = #{sum}\nsqrt(2) = #{Math.sqrt(2).to_s[0, 8]}\nmap = #{[1, 2, 3].map { |x| x * x }.inspect}"
    when 4
      "Storage (persist)\ncount = #{taps} (tap to +1 & save)\nloaded at start: '#{loaded_raw}'\nsave: #{save_state}"
    when 5
      "Network fetch\n#{net}"
    when 6
      "Motion (IMU)\nx #{ix.to_s[0, 6]}\ny #{iy.to_s[0, 6]}\nz #{iz.to_s[0, 6]}"
    when 7
      "Battery\n#{batt}%\n(only battery is reported on this\nbuild; wear/charge/connect = n/a)"
    when 8
      "Microphone\nmic: #{mic_on ? 'ON' : 'off'} (tap toggles)\nframes #{aud_frames}, last #{aud_bytes}B"
    when 9
      "Image (drawn in Ruby)\ncanvas: rect/line/text below\ntap = redraw"
    when 10
      "GPS location\n#{loc}\n(Beta install only)"
    end
  g2.setText("API Tour #{page + 1}/#{PAGES}\n\n#{body}")
end

set_page = lambda do |p|
  g2.imu(false) if page == 6
  if page == 8
    g2.mic(false)
    mic_on = false
  end
  img_req = "off" if page == 9   # leaving the image page -> remove image container
  page = p % PAGES
  g2.imu(true) if page == 6
  img_req = "on" if page == 9    # entering -> add image container (done in task)
end

# Input (synchronous): tap/swipe in place. Persist is requested here, done in the task.
g2.onEvent do |type|
  t = type.to_s
  last = t
  if t == "up"
    set_page.call(page - 1)
  elsif t == "down"
    set_page.call(page + 1)
  elsif t == "tap"
    if page == 4
      taps += 1
      save_req = true
    elsif page == 5
      net_req = true unless net_busy
    elsif page == 8
      mic_on = !mic_on
      g2.mic(mic_on)
    elsif page == 9
      draw_demo.call               # redraw (Ruby canvas drawing)
    end
  end
  render.call
end

# IMU data (only while g2.imu(true))
g2.onImu do |x, y, z|
  ix = x.to_f
  iy = y.to_f
  iz = z.to_f
  render.call if page == 6
end

# Microphone frames (only while g2.mic(true))
g2.onAudio do |bytes|
  aud_frames += 1
  aud_bytes = bytes.to_i
  render.call if page == 8
end

render.call

# Background task (async): per-second tick, battery poll, persist, network fetch
Task.new do
  loop do
    secs += 1
    # Poll battery while on the Battery page (getDeviceInfo is reliable;
    # onDeviceStatusChanged payloads were empty on this build).
    if page == 7
      begin
        dd = g2.device.await
        ss = dd ? dd[:status] : nil
        batt = ss ? ss[:batteryLevel].to_s : "?"
      rescue => e
        batt = "err: #{e}"
      end
    end
    if page == 10
      l = g2.location
      loc = l ? "lat #{l[:lat].to_s[0, 8]}\nlon #{l[:lon].to_s[0, 9]}" : "no fix yet"
    end
    if img_req
      r = img_req
      img_req = nil
      begin
        g2.imageMode(r == "on").await   # rebuild page (add/remove image container)
        render.call
        draw_demo.call if r == "on"     # draw from Ruby (canvas) and show
      rescue => e
        # image error ignored
      end
    end
    if save_req
      save_req = false
      begin
        ok = g2.store("ruby_taps", taps.to_s).await
        save_state = ok ? "saved ok (#{taps})" : "store returned false"
      rescue => e
        save_state = "save err: #{e}"
      end
    end
    if net_req
      net_req  = false
      net_busy = true
      net = "fetching..."
      render.call
      begin
        JS.global.fetch("https://api.github.com/repos/picoruby/picoruby") do |res|
          b = res.to_binary.to_s
          net = "HTTP #{res[:status].to_i}\n#{b[0, 70]}..."
        end
      rescue => e
        net = "failed: #{e}"
      end
      net_busy = false
    end
    render.call
    sleep 1
  end
end
