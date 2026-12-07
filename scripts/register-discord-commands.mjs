// Registers the bot's slash commands with Discord: `npm run discord:register`.
// Needs DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in the environment or .env.
// Re-run whenever src/lib/server/discord/commands.json changes.
import { readFileSync, existsSync } from 'node:fs';

if (existsSync('.env')) {
	for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
		const match = line.match(/^(DISCORD_[A-Z_]+)=["']?([^"'\r\n]*)/);
		if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
	}
}

const { DISCORD_APPLICATION_ID: applicationId, DISCORD_BOT_TOKEN: botToken } = process.env;
if (!applicationId || !botToken) {
	console.error('Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN first.');
	process.exit(1);
}

const commands = JSON.parse(readFileSync('src/lib/server/discord/commands.json', 'utf8'));
const response = await fetch(`https://discord.com/api/v10/applications/${applicationId}/commands`, {
	method: 'PUT',
	headers: { 'Content-Type': 'application/json', Authorization: `Bot ${botToken}` },
	body: JSON.stringify(commands)
});

if (!response.ok) {
	console.error(`Discord rejected the commands (${response.status}):`, await response.text());
	process.exit(1);
}
const registered = await response.json();
console.log(
	`Registered ${registered.length} commands: ${registered.map((c) => '/' + c.name).join(', ')}`
);
