# SSH Server Health ps1

**SSH Server Health ps1** is a Node.js-based SSH client that connects to Windows SSH servers, executes PowerShell scripts (.ps1) to gather server health information, and returns the results as JSON.

## Project Overview

This project provides a REST API for executing PowerShell commands on remote Windows servers via SSH. It is designed to gather server health metrics including:

- Running processes (specifically MATLAB/web applications)
- System resource usage (CPU, RAM, uptime)
- User password expiration dates

The project loads PowerShell scripts from a local `scripts/` folder and executes them on remote servers, automatically converting the output to JSON format.

## Features

- **SSH Connectivity**: Connect to Windows SSH servers using password authentication
- **PowerShell Script Execution**: Load and execute .ps1 scripts from the local `scripts/` directory
- **JSON Output**: Command output is automatically converted to JSON via `ConvertTo-Json`
- **Multi-site Support**: Configure multiple server sites with individual servers in `servers.json`
- **REST API**: Express.js-based API with endpoints for:
  - Service discovery (available sites, servers, commands)
  - Running commands on all servers
  - Running commands on specific sites or servers
- **ConvertTo-Json Support**: Commands can be appended with `ConvertTo-Json` for automatic JSON parsing

## Project Structure

```
ssh-client-project/
├── .env                 # Environment variables (SSH credentials)
├── .env.example         # Example environment variables
├── commands.json        # Command configuration mapping
├── package.json         # Node.js dependencies
├── servers.json         # Server configuration (sites and servers)
├── server.js            # Main Express.js API server
├── jest.config.js       # Jest testing configuration
├── .gitignore           # Git ignore rules
├── scripts/             # PowerShell scripts folder
│   ├── get_proc_matlab.ps1    # Get running MATLAB processes
│   ├── get_server_stats.ps1   # Get CPU, RAM, and uptime stats
│   └── get_users_passwordexpirydate.ps1  # Get user password expiration dates
├── __tests/             # Integration test files
└── node_modules/        # npm dependencies
```

## Configuration

### Environment Variables (.env)

Create a `.env` file based on `.env.example`:

```
TEST_SSH_HOST=your_server_ip
TEST_SSH_PORT=22
TEST_SSH_USER=your_username
TEST_SSH_PASSWORD=your_password
TEST_SSH_COMMAND=get_proc_matlab
```

### servers.json

Server configuration defining sites and their servers:

```json
{
  "sites": [
    {
      "site": {
        "name": "Site Name",
        "id": "SITE123",
        "timezone": "America/Mexico_City"
      },
      "servers": [
        {
          "name": "ServerName",
          "host": "192.168.1.1",
          "port": 22,
          "user": "username",
          "password": "password"
        }
      ]
    }
  ]
}
```

### commands.json

Command configuration mapping script names:

```json
{
  "commands": {
    "get_proc_matlab": "get_proc_matlab",
    "get_server_stats": "get_server_stats",
    "get_users_passwordexpirydate": "get_users_passwordexpirydate"
  },
  "default": "get_proc_matlab",
  "require_converttojson": true
}
```

### PowerShell Scripts (.ps1)

Scripts in the `scripts/` folder receive the script name (without `.ps1` extension) as the command value. The server automatically loads the corresponding .ps1 file and uses its content as the command to execute remotely.

Example: `get_proc_matlab.ps1` is loaded when the command `get_proc_matlab` is executed.

## API Endpoints

### GET `/`

Returns service discovery information - available sites, servers, and commands. Does not accept `?command=` query parameter for execution.

**Response:**
```json
{
  "success": true,
  "totalSites": 6,
  "siteIdentifiers": [...],
  "availableServers": ["MEXI105MATLABWAPP", "MEXI800WMLA01", ...],
  "availableCommands": ["get_proc_matlab", "get_server_stats", "get_users_passwordexpirydate"]
}
```

### GET `/sites`

Run all scripts or specified command for all servers.

**Query Parameters:**
- `command`: Specific command to run (defaults to "all")

### GET `/sites/site/:id`

Execute commands for a specific site by ID (numeric index or string ID).

**Query Parameters:**
- `command`: Specific command to run

### GET `/sites/site/:id/servers`

Execute commands for all servers within a specific site.

**Query Parameters:**
- `command`: Specific command to run

### GET `/sites/site/:id/servers/:name`

Execute commands for a specific server by name within a site.

**Query Parameters:**
- `command`: Specific command to run

## How It Works

1. The server loads configuration from `servers.json` and `commands.json`
2. PowerShell scripts from the `scripts/` folder are loaded and mapped to command names
3. When an API endpoint is hit, SSH connections are established to the configured servers
4. The corresponding PowerShell script is executed on each server
5. Output is parsed - if valid JSON, it's stored in `json_response`; otherwise, raw output is kept
6. If `require_converttojson` is true in `commands.json`, `ConvertTo-Json` is appended to commands that don't already include it
7. Results are returned as JSON with standardized format

## Development

### Prerequisites

- Node.js (v14 or higher)
- npm or yarn

### Installation

```bash
npm install
```

### Running the Server

```bash
npm start
```

The server will start on port 3000 (or the port specified in `PORT` environment variable).

### Testing

Integration tests require SSH credentials. Set environment variables or use `.env`:

```bash
TEST_SSH_HOST=your_host TEST_SSH_USER=your_user TEST_SSH_PASSWORD=your_password npm test
```

### Adding New Scripts

1. Create a new `.ps1` file in the `scripts/` folder
2. Add the command mapping in `commands.json`:
   ```json
   "new_command": "script_name_without_extension"
   ```