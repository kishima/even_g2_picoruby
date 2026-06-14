# Your PicoRuby program — a guided tour of every bridge feature (window.G2),
# written as a class. State lives in instance variables (@page, @taps, ...) and
# the work is split into methods; the event/Task blocks just call those methods.
# Edit this file; it is the whole app. main.ts imports it as a string (Vite ?raw).
#
# Controls: swipe up/down = change page, tap = the page's action, double-tap = exit.
#
# Two execution modes (see README "How it works"):
#   - Synchronous: the input callbacks (on_event/on_imu/on_audio) run in place;
#     they must NOT sleep or .await.
#   - Asynchronous: the per-second Task (tick) may sleep / fetch / .await; it is
#     driven by the pump in main.ts.
#
# NOTE on `this = self`: in PicoRuby, a block given to Task.new / the JS event
# callbacks does NOT reliably keep `self` (so bare `@ivars` / private calls inside
# them can target the wrong object). We capture `this = self` into a local (which
# closures DO capture reliably) and call PUBLIC methods on it. That's why
# start/on_event/on_imu/on_audio/tick are public and the helpers are private.

class ApiTour
  PAGES = 11

  def initialize(g2)
    @g2 = g2
    @page = 0
    @secs = 0
    @taps = 0
    @loaded_raw = "?"
    @save_req   = false       # tap requests a save; the Task does it (needs .await)
    @save_state = "-"
    @net = "(tap to fetch)"
    @net_busy = false
    @net_req  = false
    @info = "(loading...)"
    @ix = @iy = @iz = 0.0
    @batt = "?"               # only battery is reliable in DeviceStatus on this build
    @mic_on = false
    @aud_frames = 0
    @aud_bytes  = 0
    @loc = "?"
    @img_req = nil            # "on"/"off": switch image mode in the Task (async rebuild)
  end

  # Entry point. Runs at top level, which is itself a Task, so .await is OK here.
  def start
    load_state
    wire_events
    render
    run_loop
  end

  # --- input (synchronous: handled in place, no sleep/.await here) -------------
  # Public so the event-callback blocks can call them via an explicit receiver.
  def on_event(type)
    if type == "up"
      set_page(@page - 1)
    elsif type == "down"
      set_page(@page + 1)
    elsif type == "tap"
      on_tap
    end
    render
  end

  def on_imu(x, y, z)
    @ix = x.to_f
    @iy = y.to_f
    @iz = z.to_f
    render if @page == 6
  end

  def on_audio(bytes)
    @aud_frames += 1
    @aud_bytes = bytes.to_i
    render if @page == 8
  end

  # --- one iteration of the background loop (async: sleep/fetch/.await live here) ---
  def tick
    @secs += 1
    poll_battery  if @page == 7
    poll_location if @page == 10
    handle_image_request
    handle_save
    handle_network
    render
  end

  private

  # --- startup: load persisted state + device/user info (async, uses .await) ---
  def load_state
    begin
      @loaded_raw = @g2.read("ruby_taps").await.to_s   # SDK localStorage (persist)
      @taps = @loaded_raw.empty? ? 0 : @loaded_raw.to_i
    rescue => e
      @loaded_raw = "load err: #{e}"
    end
    begin
      d = @g2.device.await
      u = @g2.user.await
      dm = d ? d[:model].to_s : "?"
      un = u ? u[:name].to_s : "?"
      uc = u ? u[:country].to_s : "?"
      @info = "device: #{dm}\nuser: #{un} (#{uc})"
      st = d ? d[:status] : nil
      @batt = st ? st[:batteryLevel].to_s : "?"
    rescue => e
      @info = "info err: #{e}"
    end
  end

  # Register the synchronous input callbacks. `this = self` so the blocks don't
  # depend on their own `self` (see the NOTE at the top).
  def wire_events
    this = self
    @g2.onEvent { |type| this.on_event(type.to_s) }
    @g2.onImu   { |x, y, z| this.on_imu(x, y, z) }   # only while @g2.imu(true)
    @g2.onAudio { |bytes| this.on_audio(bytes) }      # only while @g2.mic(true)
  end

  # Background task: tick once a second. Same `this = self` trick.
  def run_loop
    this = self
    Task.new do
      loop do
        this.tick
        sleep 1
      end
    end
  end

  def pad(n)
    n < 10 ? "0#{n}" : n.to_s
  end

  def time_str
    dt = JS.global[:Date].new
    "#{pad(dt.getHours().to_i)}:#{pad(dt.getMinutes().to_i)}:#{pad(dt.getSeconds().to_i)}"
  end

  # Draw an image FROM Ruby with the real Canvas 2D API, then show it on the glasses.
  def draw_demo
    cv = @g2.canvas(288, 120)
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
    @g2.show(cv)
  end

  def page_body
    case @page
    when 0
      "Welcome\nSwipe = page\nTap = action\nDouble-tap = exit"
    when 1
      "Time (JS.Date)\nnow #{time_str}\nelapsed #{@secs}s (1/s = pump)"
    when 2
      "Device / User (SDK)\n#{@info}"
    when 3
      sum = (1..100).reduce(0) { |a, b| a + b }
      "Ruby / Math\nsum 1..100 = #{sum}\nsqrt(2) = #{Math.sqrt(2).to_s[0, 8]}\nmap = #{[1, 2, 3].map { |x| x * x }.inspect}"
    when 4
      "Storage (persist)\ncount = #{@taps} (tap to +1 & save)\nloaded at start: '#{@loaded_raw}'\nsave: #{@save_state}"
    when 5
      "Network fetch\n#{@net}"
    when 6
      "Motion (IMU)\nx #{@ix.to_s[0, 6]}\ny #{@iy.to_s[0, 6]}\nz #{@iz.to_s[0, 6]}"
    when 7
      "Battery\n#{@batt}%\n(only battery is reported on this\nbuild; wear/charge/connect = n/a)"
    when 8
      "Microphone\nmic: #{@mic_on ? 'ON' : 'off'} (tap toggles)\nframes #{@aud_frames}, last #{@aud_bytes}B"
    when 9
      "Image (drawn in Ruby)\ncanvas: rect/line/text below\ntap = redraw"
    when 10
      "GPS location\n#{@loc}\n(Beta install only)"
    end
  end

  def render
    @g2.setText("API Tour #{@page + 1}/#{PAGES}\n\n#{page_body}")
  end

  def set_page(p)
    @g2.imu(false) if @page == 6
    if @page == 8
      @g2.mic(false)
      @mic_on = false
    end
    @img_req = "off" if @page == 9   # leaving the image page -> remove image container
    @page = p % PAGES
    @g2.imu(true) if @page == 6
    @img_req = "on" if @page == 9    # entering -> add image container (done in Task)
  end

  def on_tap
    case @page
    when 4
      @taps += 1
      @save_req = true               # actual save happens in the Task (needs .await)
    when 5
      @net_req = true unless @net_busy
    when 8
      @mic_on = !@mic_on
      @g2.mic(@mic_on)
    when 9
      draw_demo                      # redraw (Ruby canvas drawing)
    end
  end

  # Poll battery on the Battery page (getDeviceInfo is reliable; the
  # onDeviceStatusChanged payloads were empty on this build).
  def poll_battery
    begin
      dd = @g2.device.await
      ss = dd ? dd[:status] : nil
      @batt = ss ? ss[:batteryLevel].to_s : "?"
    rescue => e
      @batt = "err: #{e}"
    end
  end

  def poll_location
    l = @g2.location
    @loc = l ? "lat #{l[:lat].to_s[0, 8]}\nlon #{l[:lon].to_s[0, 9]}" : "no fix yet"
  end

  def handle_image_request
    return unless @img_req
    r = @img_req
    @img_req = nil
    begin
      @g2.imageMode(r == "on").await   # rebuild page (add/remove image container)
      render
      draw_demo if r == "on"           # draw from Ruby (canvas) and show
    rescue => e
      # image error ignored
    end
  end

  def handle_save
    return unless @save_req
    @save_req = false
    begin
      ok = @g2.store("ruby_taps", @taps.to_s).await
      @save_state = ok ? "saved ok (#{@taps})" : "store returned false"
    rescue => e
      @save_state = "save err: #{e}"
    end
  end

  def handle_network
    return unless @net_req
    @net_req  = false
    @net_busy = true
    @net = "fetching..."
    render
    begin
      JS.global.fetch("https://api.github.com/repos/picoruby/picoruby") do |res|
        b = res.to_binary.to_s
        @net = "HTTP #{res[:status].to_i}\n#{b[0, 70]}..."
      end
    rescue => e
      @net = "failed: #{e}"
    end
    @net_busy = false
  end
end

ApiTour.new(JS.global[:G2]).start
