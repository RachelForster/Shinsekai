package studio.shinsekai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingDockControllerTest {
  private val screen = 1080

  @Test
  fun docksToTheSideTheWindowCentreIsOn() {
    assertTrue(FloatingDockController.dockLeftFor(300, screen))
    assertFalse(FloatingDockController.dockLeftFor(800, screen))
    // Dead centre goes right, where a new overlay starts.
    assertFalse(FloatingDockController.dockLeftFor(540, screen))
  }

  @Test
  fun windowCentreCountsFromTheAnchoredEdge() {
    assertEquals(150, FloatingDockController.windowCenterX(true, 100, 100, screen))
    assertEquals(930, FloatingDockController.windowCenterX(false, 100, 100, screen))
  }

  @Test
  fun avatarDraggedAcrossTheScreenDocksOnTheFarSide() {
    // Anchored right, dragged 800 px to the left: its centre is now on the left half.
    val center = FloatingDockController.windowCenterX(false, 816, 150, screen)
    assertTrue(FloatingDockController.dockLeftFor(center, screen))
  }
}
