import { SlashCommandBuilder, ChatInputCommandInteraction, DiscordAPIError, PermissionFlagsBits, MessageFlags, RESTJSONErrorCodes, type Guild, type Role } from "discord.js";
import { logErrorToDiscord } from "../../utils/errorLogger";

export const data = new SlashCommandBuilder()
    .setName("add-roles")
    .setDescription("Add roles to a batch of users by their Discord IDs")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(option => 
        option.setName("role")
            .setDescription("The role to add (mention it or type the name)")
            .setRequired(true)
    )
    .addStringOption(option => 
        option.setName("ids")
            .setDescription("Comma separated list of Discord IDs")
            .setRequired(true)
    );

const DISCORD_MESSAGE_CHARACTER_LIMIT = 2000;

interface RoleAssignmentResult {
    addedMembers: string[];
    failedIds: string[];
}

async function addRoleToMembers(guild: Guild, role: Role, memberIds: string[]): Promise<RoleAssignmentResult> {
    const result: RoleAssignmentResult = { addedMembers: [], failedIds: [] };

    for (const memberId of memberIds) {
        try {
            const member = await guild.members.fetch(memberId);
            await member.roles.add(role);
            result.addedMembers.push(`${member.user.tag} (\`${memberId}\`)`);
        } catch (error) {
            const isUnknownMember = error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember;
            if (!isUnknownMember) {
                await logErrorToDiscord(`assignRoles command (id ${memberId})`, error);
            }
            result.failedIds.push(memberId);
        }
    }

    return result;
}

function buildResultMessage(roleName: string, { addedMembers, failedIds }: RoleAssignmentResult): string {
    let responseMessage = `### Results for adding ${roleName}:\n`;

    if (addedMembers.length > 0) {
        responseMessage += `**✅ Added to:**\n${addedMembers.join("\n")}\n`;
    }

    if (failedIds.length > 0) {
        responseMessage += `**❌ Failed for IDs (Check if they are in the server):**\n${failedIds.join(", ")}`;
    }

    return responseMessage;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inCachedGuild()) {
        await interaction.reply({ content: "This must be used in a server.", flags: MessageFlags.Ephemeral });
        return;
    }

    const role = interaction.options.getRole("role", true);
    const rawIds = interaction.options.getString("ids") ?? "";
    const memberIds = rawIds.split(/[\s,]+/).filter(id => id.length > 0);

    await interaction.deferReply();

    const result = await addRoleToMembers(interaction.guild, role, memberIds);
    const responseMessage = buildResultMessage(role.name, result);

    if (responseMessage.length > DISCORD_MESSAGE_CHARACTER_LIMIT) {
        await interaction.editReply({ content: "Role added, but the list of users is too long to display here." });
    } else {
        await interaction.editReply({ content: responseMessage });
    }
}


