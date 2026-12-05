import nodemailer from 'npm:nodemailer@10.6.3';

const MAILBOX = /^[^\s\u0000-\u001f\u007f,;<>@"\\]+@[^\s\u0000-\u001f\u007f,;<>@"\\]+\.[^\s\u0000-\u001f\u007f,;<>@"\\]+$/u;
const SENDER_NAME = '서울대학교 보건정치경제연구실';

// 성공은 Gmail이 수신자 한 명의 메일을 접수한 경우다. 계정 작업은 이미 끝났으므로
// 발송 실패를 별도로 돌려준다. 메일 본문·주소·인증값이 들어갈 수 있는 SMTP 오류는 기록하지 않는다.
export async function sendNotice(to: string, subject: string, text: string): Promise<boolean> {
  const user = Deno.env.get('NOTICE_SMTP_USER')?.trim();
  const pass = Deno.env.get('NOTICE_SMTP_PASSWORD')?.replace(/\s/g, '');
  if (!user || !pass || !MAILBOX.test(user) || !MAILBOX.test(to) || to.toLowerCase().endsWith('.invalid')) return false;
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const result = await transport.sendMail({
      from: { name: SENDER_NAME, address: user }, to: { name: '', address: to },
      subject: '[보건정치경제연구실] ' + subject, text,
    });
    return result.accepted.length === 1 && result.rejected.length === 0;
  } catch {
    return false;
  } finally {
    transport.close();
  }
}
