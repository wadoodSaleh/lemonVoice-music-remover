# Music Remover

This app removes music from a video and tries to keep the vocal track.

It works through a small local website on your laptop:
- you open the page in your browser
- upload a video
- wait while the app separates the vocals
- download the new video

This guide is written for someone with little or no programming experience.

## What You Need

You need a Windows laptop with:
- internet for the first setup
- enough free space for video processing
- Node.js installed
- Python installed

Recommended free space:
- at least `10 GB` free for short videos
- `20 GB` or more for long videos or movies

## Before You Start

This app creates temporary files while it works.

Those files are stored here:
- [storage](your project directory/storage)

Important:
- the first time you use the app, it may download a large AI model
- processing full movies can create large temporary files
- uploads and temp processing files are now cleaned automatically
- finished jobs are removed when you restart the session, or automatically after a short timeout

## Step 1: Install Node.js

1. Open [https://nodejs.org/](https://nodejs.org/)
2. Download the `LTS` version
3. Run the installer
4. Keep clicking `Next`
5. Finish the install

After that, restart your laptop if Windows asks you to.

## Step 2: Install Python

1. Open [https://www.python.org/downloads/](https://www.python.org/downloads/)
2. Download the latest Python 3 version
3. Run the installer
4. Very important: check the box that says `Add Python to PATH`
5. Finish the install

## Step 3: Open This Project Folder

Put this project somewhere easy to find, for example:

`D:\music remover`

## Step 4: Open Terminal in This Folder

On Windows:

1. Open the project folder in File Explorer
2. Click the address bar
3. Type `powershell`
4. Press `Enter`

A terminal window should open inside this folder.

## Step 5: Install the App Dependencies

In the PowerShell window, run:

```powershell
npm install
```

Wait until it finishes.

You only need to do this once unless something breaks or the app is updated.

## Step 6: Start the App

In the same PowerShell window, run:

```powershell
npm start
```

Leave this window open while using the app.

If it starts correctly, it should mention:

`http://localhost:3000`

## Step 7: Open the App

Open your web browser and go to:

[http://localhost:3000](http://localhost:3000)

## Step 8: Use the App

1. Click the upload area
2. Pick your video
3. Click `Extract Vocals`
4. Wait for processing to finish
5. Preview the result
6. Download the finished vocal-only video

Notes:
- the first run can be much slower because the model may download first
- long videos and movies can take a long time on a basic laptop
- do not close the terminal while a video is being processed

## If It Feels Slow

This is normal on a basic laptop.

Things that help:
- close other heavy programs
- keep the laptop plugged in
- process one video at a time
- do not use battery saver mode

## Storage Cleanup

This app saves temporary and output files in:

- [storage](/storage)

This app now does most cleanup automatically:

- uploaded source files are deleted after processing
- temporary extracted audio is deleted after processing
- failed jobs are cleaned shortly after the error
- completed jobs are deleted when you press `Start Over`
- completed jobs are also auto-removed after a short timeout if you leave the page open

If you want a full manual reset:

1. Close the app browser tab
2. Stop the terminal by pressing `Ctrl + C`
3. Open the [storage](/storage) folder
4. Delete old files inside `uploads`, `outputs`, and other leftover temp files

Do not delete the project files outside `storage`.

## How To Start It Again Later

Whenever you want to use the app again:

1. Open PowerShell in the project folder
2. Run:

```powershell
npm start
```

3. Open [http://localhost:3000](http://localhost:3000)

## Troubleshooting

### The page does not open

Make sure:
- the PowerShell window is still open
- you ran `npm start`
- the address is exactly `http://localhost:3000`

### `npm` is not recognized

Node.js is not installed correctly.

Fix:
- reinstall Node.js from [https://nodejs.org/](https://nodejs.org/)

### `python` is not recognized

Python is not installed correctly or was not added to PATH.

Fix:
- reinstall Python from [https://www.python.org/downloads/](https://www.python.org/downloads/)
- make sure `Add Python to PATH` is checked

### Processing fails on huge videos

Possible reasons:
- not enough disk space
- not enough memory
- the laptop is too slow for that file size

Try:
- freeing disk space
- cleaning the `storage` folder
- trying a shorter clip first
- closing other programs

## Project Files You Will Most Likely Use

- [README.md](/README.md)
- [package.json](/package.json)
- [storage](/storage)
