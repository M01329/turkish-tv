# Installing Türk TV on your Samsung TV (Windows)

You do this once. It takes about 30 minutes. Your PC and your TV must be on the same Wi-Fi.

## 1. Find your PC's IP address
Press Start, type `cmd` and open it. Type `ipconfig` and press Enter.
Write down the **IPv4 Address** (for example `192.168.1.23`).

## 2. Turn on developer mode on the TV
1. On the TV, open **Apps**.
2. With the remote, press **1 2 3 4 5** (use the on-screen number pad if your remote has no numbers).
3. Switch **Developer mode** to **On**.
4. In **Host PC IP**, enter your PC's IP address from step 1 and press OK.
5. Restart the TV: hold the power button until the Samsung logo appears.

Also note the **TV's IP address**: Settings → General → Network → Network Status → IP Settings.

## 3. Install Tizen Studio on the PC
1. Download **Tizen Studio (with IDE installer) for Windows** from Samsung's developer site:
   https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html
2. Install it with the default settings.
3. The **Package Manager** opens. Go to the **Extension SDK** tab and install:
   - **Samsung Certificate Extension**
   - **TV Extensions** (the newest version shown)

## 4. Connect Tizen Studio to the TV
1. In Tizen Studio: **Tools → Device Manager**.
2. Click **Remote Device Manager** (the icon with a monitor) → **+**.
3. Name: `TV`, IP: your **TV's** IP address, Port: `26101` → **Add**.
4. Switch **Connection** to **On**. The TV appears in the device list.

## 5. Make your signing certificate (with your own Samsung account)
1. **Tools → Certificate Manager → +**.
2. Choose **Samsung** → **TV** → profile name `TurkTV` → Next.
3. **Create a new author certificate**: enter a name and a password you choose → Next.
4. Sign in with your **Samsung account** when asked.
5. Distributor certificate: keep **Public** privilege. The TV's ID (DUID) is filled in automatically because the TV is connected → **Next → Finish**.

## 6. Install the app
1. Unzip **TurkTV.zip** somewhere, for example `Documents\TurkTV`.
2. In Tizen Studio: **File → Import → General → Existing Projects into Workspace** → select that folder → **Finish**.
3. Right-click the **TurkTV** project → **Run As → Tizen Web Application**.

The app opens on the TV and from now on it sits in your **Apps** like any other app.
You can switch developer mode off again afterwards if you like.

## Using it
| Remote | In the channel list | Full screen |
|---|---|---|
| ▲ ▼ | Choose a channel (it previews after a second) | Next / previous channel |
| ◀ ▶ | Switch between categories and channels | Show the channel banner |
| OK | Watch full screen | Back to the channel list |
| 0–9 | Jump to a channel number | Jump to a channel number |
| CH +/− | Next / previous channel | Next / previous channel |
| BACK | Press twice to exit | Back to the channel list |

The channel list is loaded from GitHub every time the app starts, so the weekly fixes reach the TV automatically. If the internet is down, the app uses the last list it saw.

## If something goes wrong
- **TV doesn't appear in Device Manager:** check the Host PC IP on the TV matches your PC, restart the TV, and allow Tizen Studio through the Windows firewall.
- **Certificate error when installing:** make the certificate again (step 5) while the TV is connected, so its ID is included.
- **App disappeared after a TV reset:** repeat steps 2, 4 and 6.
