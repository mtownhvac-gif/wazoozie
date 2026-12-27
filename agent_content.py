"""Generate public Markdown from the same rendered content people read."""
from html.parser import HTMLParser
from urllib.parse import urljoin
import re

class Markdown(HTMLParser):
    def __init__(self, origin):
        super().__init__(); self.origin=origin; self.parts=[]; self.in_main=False; self.skip=0; self.links=[]
    def handle_starttag(self, tag, attrs):
        a=dict(attrs)
        if tag=='main': self.in_main=True
        if not self.in_main:return
        if tag in ('script','style'):self.skip+=1
        if self.skip:return
        if tag in ('h1','h2','h3','h4'):self.parts.append('\n\n'+'#'*int(tag[1])+' ')
        elif tag in ('p','div','section','article','figure','blockquote','details'):self.parts.append('\n\n')
        elif tag=='li':self.parts.append('\n- ')
        elif tag=='br':self.parts.append('\n')
        elif tag=='a':self.links.append(urljoin(self.origin,a.get('href','')));self.parts.append('[')
    def handle_endtag(self,tag):
        if tag=='main':self.in_main=False
        if not self.in_main:return
        if tag in ('script','style'):self.skip=max(0,self.skip-1);return
        if self.skip:return
        if tag=='a' and self.links:self.parts.append(']('+self.links.pop()+')')
        elif tag in ('p','h1','h2','h3','h4','li','section','article','blockquote'):self.parts.append('\n\n')
    def handle_data(self,data):
        if self.in_main and not self.skip:self.parts.append(re.sub(r'\s+',' ',data))

def referral_index(origin):
    from local_help import PEOPLE
    groups = [
        ('Auto repair', '/auto-mechanics/', [p for p in PEOPLE if p['category'] == 'automotive' and not p.get('vehiclewrap')]),
        ('Real estate', '/real-estate-agents/', [p for p in PEOPLE if p['category'] == 'realestate']),
        ('Vehicle wraps', '/vehicle-wraps/', [p for p in PEOPLE if p.get('vehiclewrap')]),
    ]
    lines = ['\n## Expanded local referrals\n', f'[Local directory]({origin}/local-help/) connects home services, automotive care and real estate. Open each profile for its public contact details and evidence limits.\n']
    for title, path, profiles in groups:
        lines.append(f'### [{title}]({origin}{path})\n')
        lines.extend(f"- [{p['name']}]({origin}/businesses/{p['slug']}/)" for p in profiles)
        lines.append('')
    lines.append('These profiles use their published contact methods. The home-service request form does not submit an inquiry to them.\n')
    return '\n'.join(lines) + '\n'

def generate(out,origin):
    disclosure = 'Wazoozie provides local recommendations and public business information for home services, automotive care and real estate. New referral profiles identify owner recommendations and linked public sources; those are not independent credential inspections. You choose who to contact and agree on services directly.'
    delivery = 'When online requests are available for a listed home-service business and the visitor gives explicit consent, contact and project details go through Zapier to wazooziehelp@gmail.com for Wazoozie Help to review and forward to the selected business. Saving notes alone and preparing an email draft do not send email. Direct calls, external booking links and business website links go to the named business or its provider. Email-service acceptance does not confirm inbox receipt or book an appointment.'
    directory = out / 'llms.txt'
    if directory.exists():
        summary = directory.read_text()
        summary = summary.replace('The directory is being developed for southeastern Pennsylvania, South Jersey, and northern Delaware. Provider coverage in NJ and DE is not yet confirmed.', 'The current directory focuses on Delco, Chester County and the Main Line in Pennsylvania. Each business confirms coverage for the exact address; New Jersey and Delaware coverage is unconfirmed.')
        summary = summary.replace('Middletown request submission with consent authorizes delivery through Zapier.', 'Consented requests for any enabled home-service listing go through Zapier to Wazoozie Help for review and forwarding to the selected business.')
        summary = summary.replace('Email forms prepare drafts; they do not automatically deliver leads.', delivery)
        summary = summary.replace('Listed businesses have been vetted by Wazoozie;', 'Home-service profile evidence panels describe selection and recorded checks;')
        summary += referral_index(origin) + origin + '/pricing-guide/ links source-reported national planning ranges with scope notes and dates, separate from referral-business estimator links. These are not a local price survey or guaranteed quotes. ' + origin + '/before-you-say-yes/ offers behavior-based buying questions across directory industries. These profiles describe owner recommendations and linked public business details; they do not claim independent credential inspections.\n\n## Public daily learning game\n\n' + origin + '/good-call-club/ offers five daily quiz questions with browser-local nonmonetary points and digital badges. No cash, discounts, prizes or affiliate reward offers are promised. It does not sync quiz progress to accounts.\n\n## Account and agent capabilities\n\n' + origin + '/account/ offers optional, user-operated passkey sign-in for private saved projects and favorite home-service businesses. It is excluded from the public sitemap. Browsing and direct business contact do not require an account. Delegated OAuth access, an authenticated MCP service and autonomous appointment booking are not implemented or advertised. Private account data and submitted briefs have no public listing endpoint.\n'
        directory.write_text(summary)
    for f in out.rglob('index.html'):
        path='/' if f.parent==out else '/'+str(f.parent.relative_to(out))+'/'
        if path=='/404/':continue
        parser=Markdown(origin+path);parser.feed(f.read_text())
        content=re.sub(r'\n[ \t]+','\n',''.join(parser.parts))
        content=re.sub(r'\n{3,}','\n\n',content).strip()
        target=out/'agent-content'/f.relative_to(out).with_suffix('.md')
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_text('Source: '+origin+path+'\n\n'+content+'\n\n## About this directory\n\n'+disclosure+'\n\n'+delivery+'\n')
