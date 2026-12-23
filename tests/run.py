"""The browser tests, in headless chromium.

python tests/run.py                  the test pages (both flavors) and the demo, served from here
python tests/run.py --demo-url URL   only the demo test, against a deployed page
"""
import argparse
import sys
import threading

from playwright.sync_api import sync_playwright

from serve import server

TOPICS = ["values", "callbacks", "errors", "garbage", "async", "modules", "threads", "install"]
failures = []
count = 0


def report(label, ok, detail=""):
    global count
    count += 1
    print(f"{'ok  ' if ok else 'FAIL'} {label}", flush=True)
    if not ok:
        failures.append(label)
        print("     " + str(detail).replace("\n", "\n     "), flush=True)


def check(label, function):
    try:
        function()
        report(label, True)
    except Exception as error:  # noqa: BLE001
        report(label, False, error)


def run_topics(page, base, flavor):
    threads = int(flavor == "threads")
    for topic in TOPICS:
        page.goto(f"{base}/tests/test.html?topic={topic}&threads={threads}")
        page.wait_for_function("window.results !== undefined", timeout=60000)
        for result in page.evaluate("window.results"):
            report(f"[{flavor}] {topic}: {result['name']}", result["ok"], result.get("error", ""))


PIXELS = """() => {
    const canvas = document.getElementById('canvas');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0, lit = 0;
    for (let i = 0; i < data.length; i += 4) {
        sum = (sum * 31 + data[i] + 3 * data[i + 1] + 7 * data[i + 2]) % 1000000007;
        if (data[i] + data[i + 1] + data[i + 2] > 0) lit++;
    }
    return [sum, lit];
}"""


def run_demo(page, url, label, threads=False):
    """Drives the editor page: set code, Run, look at the canvas and the output."""
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.wait_for_selector("#status[data-state=ready]", timeout=60000)
    output = lambda: page.inner_text("#output")  # noqa: E731
    pixels = lambda: page.evaluate(PIXELS)  # noqa: E731

    def run(code=None, example=None):
        if example is not None:
            page.select_option("#examples", index=example)
        if code is not None:
            page.evaluate("code => window.demo.setCode(code)", code)
        page.click("#run")
        page.wait_for_selector("#status:not([data-state=loading])")

    def loads():
        status = page.inner_text("#status")
        assert "ready (Lua 5.5" in status, status
        assert f"threads: {'yes' if threads else 'no'}" in status, status
        assert pixels()[1] == 0, "the canvas is not empty at the start"

    def editor():
        kind = page.get_attribute("#editor", "data-editor")
        assert kind == "codemirror", f"editor is a {kind}"
        assert page.locator("#editor .cm-content span[class]").count() > 5, "no syntax highlighting"

    def code_from_the_editor():
        run('local c = js.global.document:getElementById("canvas"):getContext("2d")\n'
            'c.fillStyle = "#ff0000"\nc:fillRect(10, 10, 100, 50)\nprint("drawn", 6 * 7)')
        page.wait_for_function("document.getElementById('output').innerText.includes('drawn')")
        assert "drawn\t42" in output(), output()
        assert pixels()[1] == 100 * 50, pixels()

    def static_example():
        run(example=0)
        page.wait_for_function("document.getElementById('output').innerText.includes('canvas is')")
        assert "canvas is 480 x 360" in output(), output()
        assert pixels()[1] > 100000, pixels()

    def animation():
        run(example=1)
        page.wait_for_function("document.getElementById('output').innerText.includes('balls')")
        page.wait_for_timeout(300)
        first = pixels()
        page.wait_for_timeout(300)
        second = pixels()
        assert first[1] > 0 and first[0] != second[0], f"the canvas does not change: {first} {second}"

    def stop():
        page.click("#stop")
        page.wait_for_function("document.getElementById('output').innerText.includes('stopped')")
        first = pixels()
        page.wait_for_timeout(300)
        assert first[1] == 0 and pixels() == first, "the animation still draws after Stop"

    def mouse():
        run(example=2)
        page.wait_for_function("document.getElementById('output').innerText.includes('move the mouse')")
        box = page.locator("#canvas").bounding_box()
        page.mouse.move(box["x"] + 100, box["y"] + 100)
        page.mouse.move(box["x"] + 200, box["y"] + 150, steps=10)
        page.mouse.click(box["x"] + 200, box["y"] + 150)
        page.wait_for_function("document.getElementById('output').innerText.includes('click at')")
        page.wait_for_timeout(100)
        assert pixels()[1] > 50, pixels()

    def await_example():
        run(example=3)
        page.wait_for_selector("#status[data-state=running]")
        page.wait_for_timeout(200)
        first = pixels()
        page.wait_for_timeout(200)
        assert first[1] > 0 and pixels()[0] != first[0], "the sorting animation does not change"
        # Ctrl+Enter runs too (and stops the sort that is still running)
        page.evaluate("window.demo.setCode('print(\"via key\")')")
        page.keyboard.press("Control+Enter")
        page.wait_for_function("document.getElementById('output').innerText.includes('via key')")
        page.wait_for_timeout(200)
        assert "swaps" not in output(), output()

    def error():
        run('local function draw()\n  local x = nil + 1\nend\ndraw()')
        page.wait_for_selector("#status[data-state=error]")
        text = output()
        assert "LuaError: editor:2: attempt to perform arithmetic on a nil value" in text, text
        assert "stack traceback:" in text and "'draw'" in text, text
        run("this is not lua")
        page.wait_for_selector("#status[data-state=error]")
        assert "syntax error" in output(), output()

    def callback_error():
        run('js.global:setTimeout(function() error("in a callback") end, 10)')
        page.wait_for_selector("#status[data-state=error]")
        assert "LuaError: editor:1: in a callback" in output(), output()

    def packages():
        # lua.install: a Lua module and the C module it needs, from the page's test channel
        page.select_option("#examples", index=4)
        assert page.input_value("#packages") == "lua-greeting"
        page.click("#run")
        page.wait_for_function("document.getElementById('output').innerText.includes('added in C')", timeout=120000)
        text = output()
        assert "packages to install" in text and "1 shared libraries loaded" in text, text
        assert f"lua-cmod 1.0 {'pthreads' if threads else 'nothreads'}_0" in text, text
        assert "hello conda, 2 + 3 = 5 (added in C)" in text, text
        assert pixels()[1] > 100000, pixels()
        print("     " + " | ".join(line for line in text.splitlines() if "solved" in line or "done in" in line), flush=True)
        # a package that does not exist is an error on the page
        page.fill("#packages", "lua-this-does-not-exist")
        page.click("#run")
        page.wait_for_selector("#status[data-state=error]", timeout=120000)
        assert "No candidates were found" in output(), output()
        page.fill("#packages", "")

    for test in (loads, editor, code_from_the_editor, static_example, animation, stop, mouse, await_example, error,
                 callback_error, packages):
        check(f"[{label}] {test.__name__.replace('_', ' ')}", test)
    expected = [e for e in errors if "in a callback" not in e]
    report(f"[{label}] no unexpected page errors", not expected, "\n".join(expected))


def no_isolation(page, base):
    """A page without COOP / COEP: the threads build refuses with a clear error."""
    page.goto(f"{base}/tests/test.html?topic=values&threads=1")
    page.wait_for_function("window.results !== undefined", timeout=60000)
    errors = " ".join(r.get("error", "") for r in page.evaluate("window.results"))
    report("[no isolation] createLuaJs({threads: true}) explains what is missing",
           "threads need a cross-origin isolated page" in errors, errors[:500])
    page.goto(f"{base}/demo/index.html?threads=1")
    page.wait_for_selector("#status[data-state=ready]", timeout=60000)
    status = page.inner_text("#status")
    report("[no isolation] the demo falls back to the plain build and says so", "not cross-origin isolated" in status,
           status)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo-url", help="only the demo test, against this URL")
    args = parser.parse_args()

    servers = [] if args.demo_url else [server(isolated=True), server(isolated=False)]
    for httpd in servers:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--js-flags=--expose-gc"])
        page = lambda: browser.new_page(viewport={"width": 1280, "height": 800})  # noqa: E731
        if args.demo_url:
            run_demo(page(), args.demo_url, "deployed demo")
        else:
            base, plain = (f"http://127.0.0.1:{httpd.server_port}" for httpd in servers)
            for flavor in ("nothreads", "threads"):
                run_topics(page(), base, flavor)
            run_demo(page(), f"{base}/demo/index.html", "demo")
            run_demo(page(), f"{base}/demo/index.html?threads=1", "demo threads", threads=True)
            no_isolation(page(), plain)
        browser.close()
    for httpd in servers:
        httpd.shutdown()

    print(f"\n{count - len(failures)} of {count} passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
