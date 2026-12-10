import json,re
from pathlib import Path
from xml.sax.saxutils import escape
from docx import Document
from docx.shared import Pt,RGBColor,Mm
from docx.oxml import parse_xml,OxmlElement
from docx.oxml.ns import qn
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
from PIL import Image
from pypdf import PdfReader
root=Path('docs'); out=root/'documentation/NEXUS_LMS_Report_EMS_Style'
pages=json.loads(Path('scripts/documentation/report.json').read_text())
total_pages=len(pages)
navy='132A3B'; green='20695E'; pale='EDF5F3'; ink='182D42'; muted='526777'; white='FFFFFF'
pdf=Canvas(str(out)+'.pdf',pagesize=A4); W,H=A4
doc=Document();s=doc.sections[0];s.page_width=Mm(210);s.page_height=Mm(297);s.left_margin=s.right_margin=Pt(52);s.top_margin=Pt(69);s.bottom_margin=Pt(56);s.header_distance=Pt(28);s.footer_distance=Pt(30);s.different_first_page_header_footer=True
def run(p,t,size,color,b=False,font='Arial'):
 r=p.add_run(t);r.font.name=font;r.font.size=Pt(size);r.bold=b;r.font.color.rgb=RGBColor.from_string(color);return r
normal=doc.styles['Normal'];normal.font.name='Arial';normal.font.size=Pt(11);normal.paragraph_format.space_after=Pt(8);normal.paragraph_format.line_spacing=1.35
def line(p,side):
 border=OxmlElement('w:pBdr');e=OxmlElement('w:'+side);e.set(qn('w:val'),'single');e.set(qn('w:sz'),'5');e.set(qn('w:color'),'C7D9DB');border.append(e);p._p.get_or_add_pPr().append(border)
hp=s.header.paragraphs[0];hp.paragraph_format.tab_stops.add_tab_stop(Pt(345));run(hp,'NEXUS LMS',9,green,True);run(hp,'\tIndustrial training documentation',8,muted);line(hp,'bottom')
fp=s.footer.paragraphs[0];line(fp,'top');fp.paragraph_format.tab_stops.add_tab_stop(Pt(446));run(fp,'NEXUS LMS  /  Industrial Training Documentation\t',8,muted)
for field in ['PAGE','NUMPAGES']:
 f=OxmlElement('w:fldSimple');f.set(qn('w:instr'),field);fp._p.append(f)
 if field=='PAGE':run(fp,' / ',8,muted)
bg=s.first_page_header.paragraphs[0].add_run();bg._r.append(parse_xml('<w:pict xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><v:rect style="position:absolute;margin-left:0;margin-top:0;width:596pt;height:843pt;z-index:-251654144;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" fillcolor="#132A3B" stroked="f"/><v:rect style="position:absolute;margin-left:0;margin-top:0;width:596pt;height:14pt;z-index:-251654143;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" fillcolor="#20695E" stroked="f"/></w:pict>'))
def txt(t,x,y,size,c,font='Helvetica'):
 pdf.setFillColor(HexColor('#'+c));pdf.setFont(font,size);pdf.drawString(x,y,t)
def wp(t,size,c,b=False,font='Arial'):
 p=doc.add_paragraph();run(p,t,size,c,b,font);return p
def para(t,x,y,width,size=11):
 p=Paragraph(escape(t),ParagraphStyle('b',fontName='Helvetica',fontSize=size,leading=size*1.5,textColor=HexColor('#'+ink)));_,h=p.wrap(width,700);p.drawOn(pdf,x,y-h);return y-h-10
fig=0
for n,(title,*items) in enumerate(pages,1):
 if n==1:
  pdf.setFillColor(HexColor('#'+navy));pdf.rect(0,0,W,H,fill=1,stroke=0);pdf.setFillColor(HexColor('#'+green));pdf.rect(0,H-14,W,14,fill=1,stroke=0)
  txt('INDUSTRIAL TRAINING PROJECT REPORT',52,H-86,9,'A8DCD1');wp('INDUSTRIAL TRAINING PROJECT REPORT',9,'A8DCD1',True)
  wp(title,58,white,True,'Times New Roman').paragraph_format.space_before=Pt(80);txt(title,52,H-210,58,white,'Times-Bold')
  pdf.setStrokeColor(HexColor('#'+green));pdf.line(52,H-220,W-52,H-220)
  for t in items:
   txt(t,52,H-280,22,white,'Times-Italic');wp(t,22,white,False,'Times New Roman')
 else:
  doc.add_page_break();section=next(v for lim,v in [(4,'FRONT MATTER'),(11,'I / INTRODUCTION AND REQUIREMENTS'),(21,'II / ARCHITECTURE AND DATA'),(32,'III / IMPLEMENTATION AND TESTING'),(total_pages,'IV / RESULTS AND REFERENCES')] if n<=lim)
  txt('NEXUS LMS',52,H-37,9,green,'Helvetica-Bold');txt('Industrial training documentation',W-171,H-37,8,muted)
  pdf.setStrokeColor(HexColor('#C7D9DB'));pdf.line(52,H-46,W-52,H-46);pdf.line(52,48,W-52,48)
  txt('NEXUS LMS  /  Industrial Training Documentation',52,33,8,muted);txt(f'{n:02} / {total_pages}',W-83,33,8,muted)
  txt(section,52,H-79,9,green,'Helvetica-Bold');wp(section,9,green,True)
  size=29 if len(title)<33 else 24;txt(title,52,H-127,size,navy,'Times-Bold');wp(title,size,navy,True,'Times New Roman')
  y=H-153
  for t in items:
   if t.startswith('#'):
    key=t[1:];path=root/('screenshots/'+key if key.endswith('.png') else '.render/figures/'+key+'.png');fig+=1
    with Image.open(path) as im:w,h=im.size
    k=min((W-104)/w,215/h);pdf.drawImage(str(path),52,y-h*k,w*k,h*k);doc.add_paragraph().add_run().add_picture(str(path),width=Pt(w*k),height=Pt(h*k));y-=h*k+15
    cap=f"Figure {fig}. "+re.sub(r'^[0-9]+-','',key.removesuffix('.png')).replace('-',' ').capitalize();txt(cap,52,y,9,muted);wp(cap,9,muted);y-=18
   elif '?' in t and len(t.split('?',1)[0])<120:
    q,a=t.split('?',1);pdf.setFillColor(HexColor('#'+pale));pdf.rect(52,y-3,W-104,3,fill=1,stroke=0);y=para(q+'?',59,y-6,W-119,10);y=para(a.strip(),59,y+5,W-119,10)
    cell=doc.add_table(rows=1,cols=1).cell(0,0);shade=OxmlElement('w:shd');shade.set(qn('w:fill'),pale);cell._tc.get_or_add_tcPr().append(shade);run(cell.paragraphs[0],q+'?',10,green,True);run(cell.add_paragraph(),a.strip(),10,ink)
   else:y=para(t,52,y,W-104);wp(t,11,ink)
  if y<48:print('low content',n,round(y))
 pdf.showPage()
pdf.save();doc.save(str(out)+'.docx');print('PDF pages:',len(PdfReader(str(out)+'.pdf').pages))
