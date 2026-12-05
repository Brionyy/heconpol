import nodemailer from 'npm:nodemailer@10.6.3';
import { sendNotice } from './notices.ts';

// 실제 사용자나 SMTP에 연결하지 않는다. 관리자 화면이 발송 완료로 표시하는 조건을 고정한다.
Deno.test('승인·주소 변경은 한 명에게 보내고 SMTP 접수 및 실패를 구분한다', async () => {
  const makeTransport = nodemailer.createTransport;
  const previous = ['NOTICE_SMTP_USER', 'NOTICE_SMTP_PASSWORD'].map(k => Deno.env.get(k));
  Deno.env.set('NOTICE_SMTP_USER', 'sender@example.org');
  Deno.env.set('NOTICE_SMTP_PASSWORD', 'fixture');
  let accepts = true;
  let count = 0;
  const fakeTransport = (options: { host: string; port: number; secure: boolean }) => ({
    async sendMail(mail: { to: { address: string }; from: { name: string }; subject: string }) {
      if (options.host !== 'smtp.gmail.com' || options.port !== 465 || !options.secure) throw Error('wrong transport');
      if (mail.to.address !== 'member@example.org' || mail.from.name !== '서울대학교 보건정치경제연구실' ||
          !mail.subject.startsWith('[보건정치경제연구실] ')) throw Error('wrong headers');
      count++;
      if (!accepts) throw Error('fixture SMTP failure');
      return { accepted: [mail.to.address], rejected: [] };
    },
    close() {},
  });
  Object.assign(nodemailer, { createTransport: fakeTransport });
  try {
    for (const subject of ['회원가입이 승인되었습니다', '계정 메일이 바뀌었습니다']) {
      if (!await sendNotice('member@example.org', subject, '시험')) throw Error('접수 결과 불일치');
    }
    accepts = false;
    if (await sendNotice('member@example.org', '변경', '시험')) throw Error('SMTP 실패를 성공으로 표시');
    for (const to of ['', 'nobody@legacy.invalid', 'a@example.org,b@example.org', 'a@example.org\r\nBcc: other@example.org']) {
      if (await sendNotice(to, '변경', '시험')) throw Error('수신자 검사 실패');
    }
    Deno.env.delete('NOTICE_SMTP_PASSWORD');
    if (await sendNotice('member@example.org', '변경', '시험') || count !== 3) throw Error('보낼 수 없는 주소·설정으로 전송 시도');
  } finally {
    nodemailer.createTransport = makeTransport;
    ['NOTICE_SMTP_USER', 'NOTICE_SMTP_PASSWORD'].forEach((key, i) => {
      if (previous[i] === undefined) Deno.env.delete(key); else Deno.env.set(key, previous[i]!);
    });
  }
});
