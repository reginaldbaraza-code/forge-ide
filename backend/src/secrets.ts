import keytar from "keytar";

const SERVICE = "forge-ide";

export async function setSecret(
  account: string,
  password: string,
): Promise<void> {
  await keytar.setPassword(SERVICE, account, password);
}

export async function getSecret(account: string): Promise<string | null> {
  return keytar.getPassword(SERVICE, account);
}

export async function deleteSecret(account: string): Promise<boolean> {
  return keytar.deletePassword(SERVICE, account);
}
