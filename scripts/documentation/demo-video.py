from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

out = Path("docs/.render/demo")
out.mkdir(parents=True, exist_ok=True)
serif = "C:/Windows/Fonts/arial.ttf"
bold = "C:/Windows/Fonts/arialbd.ttf"
items = [
    ("Python Programming", "A variable has a name and holds a value.", "minutes = 30"),
    ("Evaluate an expression", "Python uses the current value of minutes.", "hours = minutes / 60"),
    ("Check your understanding", "What happens when minutes changes to 90?", "print(hours)"),
]
for index, (title, explanation, code) in enumerate(items):
    image = Image.new("RGB", (854, 480), "#eff7f3")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 854, 10), fill="#08745e")
    draw.text((55, 44), "NEXUS LMS DEMO LESSON", font=ImageFont.truetype(bold, 19), fill="#08745e")
    draw.text((55, 100), title, font=ImageFont.truetype(bold, 46), fill="#173931")
    draw.text((55, 182), explanation, font=ImageFont.truetype(serif, 26), fill="#526963")
    draw.rounded_rectangle((55, 249, 799, 389), radius=16, fill="#173931")
    draw.text((83, 292), code, font=ImageFont.truetype(bold, 37), fill="#e8fbf3")
    draw.text((55, 427), f"Lesson step {index + 1} of 3", font=ImageFont.truetype(serif, 17), fill="#526963")
    image.save(out / f"step-{index}.png")
(out / "frames.txt").write_text("file 'step-0.png'\nduration 4\nfile 'step-1.png'\nduration 4\nfile 'step-2.png'\nduration 4\nfile 'step-2.png'\n", encoding="utf-8")
