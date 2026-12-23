export interface PassiveSecurityFixture {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export function startPassiveSecurityFixture(targetDir: string, port?: number): Promise<PassiveSecurityFixture>;
